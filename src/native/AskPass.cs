using System;
using System.IO;
using System.IO.Pipes;
using System.Text;

internal static class AskPass
{
    private static int Main(string[] args)
    {
        if (args.Length != 1 || args[0].Length > 4096) return 1;
        string pipe = Environment.GetEnvironmentVariable("RELAY_AUTH_PIPE");
        string token = Environment.GetEnvironmentVariable("RELAY_AUTH_TOKEN");
        if (String.IsNullOrEmpty(pipe) || String.IsNullOrEmpty(token)) return 1;

        try
        {
            using (var client = new NamedPipeClientStream(".", pipe, PipeDirection.InOut))
            {
                client.Connect(3000);
                var encoding = new UTF8Encoding(false, true);
                string hint = Environment.GetEnvironmentVariable("SSH_ASKPASS_PROMPT") ?? "";
                byte[] request = encoding.GetBytes(token + "\n" + Convert.ToBase64String(encoding.GetBytes(args[0])) + "\n" + hint + "\n");
                client.Write(request, 0, request.Length);
                client.Flush();

                // The broker returns raw UTF-8 bytes followed by a newline.
                using (var secret = new MemoryStream())
                {
                    int next;
                    while ((next = client.ReadByte()) != -1 && next != '\n')
                    {
                        if (secret.Length >= 16384) return 1;
                        secret.WriteByte((byte)next);
                    }
                    if (next != '\n' || secret.Length == 0) return 1;
                    Stream stdout = Console.OpenStandardOutput();
                    byte[] buffer = secret.GetBuffer();
                    stdout.Write(buffer, 0, (int)secret.Length);
                    stdout.WriteByte((byte)'\n');
                    stdout.Flush();
                    Array.Clear(buffer, 0, buffer.Length);
                }
            }
            return 0;
        }
        catch (Exception)
        {
            return 1;
        }
    }
}
