using System;
using System.Diagnostics;
using System.IO;
using Microsoft.Web.WebView2.Core;

namespace QuickLook.Plugin.Hwp
{
    internal sealed class DocumentResource : IDisposable
    {
        private FileStream _stream;

        internal void Respond(
            CoreWebView2Environment environment,
            CoreWebView2WebResourceRequestedEventArgs e,
            string path)
        {
            string headers =
                $"Access-Control-Allow-Origin: https://{ViewerAssets.Host}\r\n" +
                "Access-Control-Allow-Methods: GET, OPTIONS\r\n" +
                "Access-Control-Allow-Headers: *\r\n" +
                "Cache-Control: no-store\r\n" +
                "Content-Type: application/octet-stream\r\n";

            void SendResponse(int status, string reason, Stream content = null)
            {
                e.Response = environment.CreateWebResourceResponse(
                    content ?? Stream.Null, status, reason, headers);
            }

            if (e.Request.Method == "OPTIONS")
            {
                SendResponse(204, "No Content");
                return;
            }

            if (_stream != null)
            {
                SendResponse(409, "Conflict");
                return;
            }

            try
            {
                _stream = new FileStream(path, FileMode.Open, FileAccess.Read,
                    FileShare.ReadWrite | FileShare.Delete);
            }
            catch (IOException ex) when (ex is FileNotFoundException || ex is DirectoryNotFoundException)
            {
                SendResponse(404, "Not Found");
                return;
            }
            catch (UnauthorizedAccessException)
            {
                SendResponse(403, "Forbidden");
                return;
            }
            catch (IOException ex)
            {
                Debug.WriteLine($"[QuickLook.Hwp] File open failed: {ex}");
                SendResponse(503, "File Unavailable");
                return;
            }

            // Keep the stream alive until the web viewer has consumed the response.
            SendResponse(200, "OK", _stream);
        }

        public void Dispose()
        {
            _stream?.Dispose();
            _stream = null;
        }
    }
}
