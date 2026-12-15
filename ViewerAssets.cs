using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;

namespace QuickLook.Plugin.Hwp
{
    internal static class ViewerAssets
    {
        // A new build must not reuse another installation's cached HTML or modules.
        internal static readonly string Host = $"hwp-{typeof(Plugin).Module.ModuleVersionId:N}.example";

        // QuickLook creates a viewer for each preview. Share successful checks across instances.
        private static readonly Dictionary<string, FileInfo> Verified =
            new Dictionary<string, FileInfo>(StringComparer.OrdinalIgnoreCase);

        internal static string Resolve()
        {
            Assembly assembly = typeof(Plugin).Assembly;
            string location = assembly.Location;

            // A shadow copy may contain only the DLL. Preserve literal '#' in the
            // original installation path when converting the file URI.
            if (AppDomain.CurrentDomain.ShadowCopyFiles &&
                Uri.TryCreate(assembly.EscapedCodeBase, UriKind.Absolute, out var origin) && origin.IsFile)
            {
                location = origin.LocalPath;
            }

            if (string.IsNullOrWhiteSpace(location) || !Path.IsPathRooted(location))
                throw new IOException("실행 중인 HWP 플러그인의 설치 경로를 확인할 수 없습니다.");

            string root = Path.GetDirectoryName(location);
            // Never mix resources from another installation, the previewed file or the current directory.
            using (var manifest = assembly.GetManifestResourceStream("Viewer.assets"))
            {
                if (manifest == null || manifest.Length == 0)
                    throw new IOException("플러그인의 리소스 목록이 없습니다.\n" + location);

                using (var reader = new StreamReader(manifest))
                {
                    string entry;
                    while ((entry = reader.ReadLine()) != null)
                    {
                        int separator = entry.IndexOf(' ');
                        if (separator != 64 || entry.Length <= 65)
                            throw new IOException("플러그인의 리소스 목록이 잘못되었습니다.\n" + location);

                        Verify(Path.Combine(root, entry.Substring(separator + 1)), entry.Substring(0, separator));
                    }
                }
            }
            return root;
        }

        private static void Verify(string path, string expected)
        {
            lock (Verified)
            {
                var file = new FileInfo(path);
                if (!file.Exists)
                {
                    Verified.Remove(path);
                    throw new FileNotFoundException("필수 파일을 찾을 수 없거나 접근할 수 없습니다.\n" + path);
                }
                if (Verified.TryGetValue(path, out var previous) &&
                    previous.Length == file.Length && previous.LastWriteTimeUtc == file.LastWriteTimeUtc)
                    return;

                Verified.Remove(path);
                string actual;
                using (var stream = file.OpenRead())
                using (var sha = SHA256.Create())
                    actual = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "");

                if (file.Length == 0 || !string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase))
                    throw new IOException("파일이 손상되었거나 플러그인과 버전이 다릅니다.\n" + path);

                Verified[path] = file;
            }
        }
    }
}
