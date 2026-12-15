using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Newtonsoft.Json;
using QuickLook.Common.Helpers;
using QuickLook.Common.Plugin;

namespace QuickLook.Plugin.Hwp
{
    public class Plugin : IViewer
    {
        public int Priority => 0;

        // WebView2 and the shared environment are accessed on the UI dispatcher.
        private static Task<CoreWebView2Environment> _environmentTask;

        private int _generation;
        private WebView2 _viewer;
        private DispatcherTimer _loadTimer;
        private DocumentResource _document;

        private sealed class HostMessage
        {
            public string type { get; set; }
            public string error { get; set; }
            public string reason { get; set; }
            public string renderer { get; set; }
            public int? pageIndex { get; set; }
            public int? pageCount { get; set; }
            public double? elapsedMs { get; set; }
        }

        public void Init()
        {
        }

        public bool CanHandle(string path)
        {
            return !Directory.Exists(path) &&
                   (path.EndsWith(".hwp", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".hwpx", StringComparison.OrdinalIgnoreCase));
        }

        public void Prepare(string path, ContextObject context)
        {
            Size desktopSize = WindowHelper.GetCurrentDesktopSize();

            const double initialRatio = 0.7;
            const double a4AspectRatio = 297.0 / 210.0;

            int height = (int)(desktopSize.Height * initialRatio);
            int width = (int)(height / a4AspectRatio);

            context.CanResize = true;
            context.PreferredSize = new Size
            {
                Width = width,
                Height = height
            };
        }

        public void View(string path, ContextObject context)
        {
            // Invalidate even callbacks that are still waiting in the dispatcher queue.
            int generation = Interlocked.Increment(ref _generation);
            var dispatcher = Application.Current?.Dispatcher ?? Dispatcher.CurrentDispatcher;
            dispatcher.InvokeAsync(async () =>
            {
                if (generation != Volatile.Read(ref _generation))
                    return;

                DisposeViewer();
                WebView2 viewer = null;
                bool IsCurrent() => generation == Volatile.Read(ref _generation) &&
                                    ReferenceEquals(_viewer, viewer);

                void Fail(string message, Exception error = null)
                {
                    if (!IsCurrent())
                        return;

                    Debug.WriteLine($"[QuickLook.Hwp] {message} {error}");
                    StopLoadTimer();
                    _document?.Dispose();
                    _viewer = null;
                    // Release the control after the current WebView2 callback returns.
                    if (viewer != null)
                        dispatcher.InvokeAsync(viewer.Dispose);

                    context.ViewerContent = new TextBlock
                    {
                        Text = message,
                        TextWrapping = TextWrapping.Wrap,
                        Margin = new Thickness(16)
                    };
                    context.IsBusy = false;
                }

                try
                {
                    viewer = new WebView2
                    {
                        HorizontalAlignment = HorizontalAlignment.Stretch,
                        VerticalAlignment = VerticalAlignment.Stretch
                    };
                    _viewer = viewer;
                    context.ViewerContent = viewer;
                    context.Title = Path.GetFileName(path);

                    if (_environmentTask == null || _environmentTask.IsFaulted || _environmentTask.IsCanceled)
                        _environmentTask = CoreWebView2Environment.CreateAsync();

                    var environmentTask = _environmentTask;
                    bool loadRequested = false;
                    _loadTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(30) };
                    _loadTimer.Tick += (_, e) =>
                    {
                        if (!IsCurrent())
                            return;

                        if (!environmentTask.IsCompleted && ReferenceEquals(environmentTask, _environmentTask))
                            _environmentTask = null;

                        Fail(loadRequested
                            ? "문서 로드 시간이 초과되었습니다. 문서를 다시 열어 주세요."
                            : "미리보기 초기화 시간이 초과되었습니다. 문서를 다시 열어 주세요.");
                    };
                    _loadTimer.Start();

                    // Verify installation files off the UI thread while WebView2 starts.
                    var rootTask = Task.Run(ViewerAssets.Resolve);
                    try
                    {
                        await Task.WhenAll(rootTask, environmentTask);
                    }
                    catch when (rootTask.IsFaulted)
                    {
                        var error = rootTask.Exception.GetBaseException();
                        Fail(error.Message + "\nHWP 플러그인을 다시 설치해 주세요.", error);
                        return;
                    }
                    var environment = await environmentTask;
                    if (!IsCurrent())
                        return;

                    await viewer.EnsureCoreWebView2Async(environment);
                    if (!IsCurrent())
                        return;

                    var core = viewer.CoreWebView2;
                    // Zoom the document only. Keep the WebView and its controls at 100%.
                    core.Settings.IsZoomControlEnabled = false;
                    core.Settings.IsPinchZoomEnabled = false;
                    _document = new DocumentResource();
                    const string hwpHost = "hwp-resource.local";
                    string hwpUrl = $"https://{hwpHost}/__current_hwp__?id={Guid.NewGuid():N}";

                    core.WebMessageReceived += (_, e) =>
                    {
                        if (!IsCurrent())
                            return;

                        HostMessage message;
                        try
                        {
                            message = JsonConvert.DeserializeObject<HostMessage>(e.WebMessageAsJson);
                        }
                        catch (JsonException ex)
                        {
                            Debug.WriteLine($"[QuickLook.Hwp] Invalid host message: {ex}");
                            return;
                        }

                        switch (message?.type)
                        {
                            case "viewer-ready":
                                if (loadRequested)
                                    return;

                                loadRequested = true;
                                // Parsing a large document may take longer than WebView2 startup.
                                _loadTimer.Interval = TimeSpan.FromMinutes(2);
                                try
                                {
                                    core.PostWebMessageAsJson(JsonConvert.SerializeObject(
                                        new { type = "load-document", url = hwpUrl }));
                                }
                                catch (Exception ex)
                                {
                                    Fail("미리보기에 문서를 전달하지 못했습니다.", ex);
                                }
                                break;

                            case "document-read":
                                _document?.Dispose();
                                break;

                            case "load-complete":
                                StopLoadTimer();
                                _document?.Dispose();
                                Debug.WriteLine($"[QuickLook.Hwp] Loaded {message.pageCount} pages " +
                                                $"with {message.renderer} in {message.elapsedMs:0} ms");
                                context.IsBusy = false;
                                break;

                            case "render-fallback":
                                Debug.WriteLine($"[QuickLook.Hwp] SVG fallback, page={message.pageIndex}, " +
                                                $"reason={message.reason}");
                                break;

                            case "init-failed":
                            case "load-failed":
                            case "render-failed":
                                // The web viewer displays the error, including individual page errors.
                                Debug.WriteLine($"[QuickLook.Hwp] {message.type}, page={message.pageIndex}, " +
                                                $"error={message.error}");
                                StopLoadTimer();
                                _document?.Dispose();
                                context.IsBusy = false;
                                break;
                        }
                    };

                    core.SetVirtualHostNameToFolderMapping(
                        ViewerAssets.Host, await rootTask, CoreWebView2HostResourceAccessKind.Deny);

                    core.AddWebResourceRequestedFilter(
                        $"https://{hwpHost}/*", CoreWebView2WebResourceContext.All);
                    core.WebResourceRequested += (_, e) =>
                    {
                        if (!IsCurrent() || e.Request.Uri != hwpUrl)
                            return;

                        try
                        {
                            _document.Respond(environment, e, path);
                        }
                        catch (Exception ex)
                        {
                            Fail("문서 데이터를 전달하지 못했습니다.", ex);
                        }
                    };

                    core.NavigationCompleted += (_, e) =>
                    {
                        if (IsCurrent() && !e.IsSuccess)
                            Fail($"미리보기 화면을 열지 못했습니다. ({e.WebErrorStatus})");
                    };

                    core.ProcessFailed += (_, e) =>
                    {
                        if (!IsCurrent())
                            return;

                        if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
                        {
                            if (ReferenceEquals(_environmentTask, environmentTask))
                                _environmentTask = null;
                        }
                        else if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited)
                            return;

                        Fail("미리보기 프로세스가 종료되었습니다. 문서를 다시 열어 주세요.");
                    };

                    core.Navigate($"https://{ViewerAssets.Host}/index.html");
                }
                catch (Exception ex)
                {
                    Fail("미리보기를 초기화하지 못했습니다. WebView2와 플러그인 설치 상태를 확인해 주세요.", ex);
                }
            });
        }

        private void StopLoadTimer()
        {
            _loadTimer?.Stop();
            _loadTimer = null;
        }

        private void DisposeViewer()
        {
            StopLoadTimer();
            var viewer = _viewer;
            _viewer = null;
            viewer?.Dispose();
            _document?.Dispose();
        }

        public void Cleanup()
        {
            int generation = Interlocked.Increment(ref _generation);
            var dispatcher = Application.Current?.Dispatcher ?? _viewer?.Dispatcher ?? Dispatcher.CurrentDispatcher;
            void CleanupCurrent()
            {
                if (generation == Volatile.Read(ref _generation))
                    DisposeViewer();
            }

            if (dispatcher.CheckAccess())
                CleanupCurrent();
            else
                dispatcher.InvokeAsync(CleanupCurrent);
        }
    }
}
