
using System.Globalization;
using System.Text.Json;

namespace CustomerDisplayHelper;

internal static class Program
{
    private static int Main(string[] args)
    {
        if (args.Length == 0)
        {
            ShowUsage();
            return 1;
        }

using var display = new DisplayController();
        string command = args[0].ToLowerInvariant();

        switch (command)
        {
            case "serve":
                return RunServer(display);

            case "welcome":
                display.ShowWelcome();
                break;

            case "total":
            case "payment":
                if (args.Length < 2 ||
                    !decimal.TryParse(
                        args[1],
                        NumberStyles.Number,
                        CultureInfo.InvariantCulture,
                        out decimal totalLbp) ||
                    totalLbp < 0)
                {
                    Console.WriteLine(
                        "Usage: CustomerDisplayHelper.exe total <totalLbp>"
                    );
                    return 1;
                }

                display.ShowCurrentTotal(totalLbp);
                break;

            case "thank-you":
                display.ShowThankYou();
                break;

            case "clear":
                display.Clear();
                break;

            case "test":
                display.ShowWelcome();
                break;

            case "ports":
                Console.WriteLine("Available serial ports:");

                string[] ports =
                    SerialDisplayConnection.GetAvailablePorts();

                Console.WriteLine(
                    ports.Length == 0
                        ? "None"
                        : string.Join(", ", ports)
                );
                break;

            case "connect-test":
                return TestConnection(args);

            default:
                ShowUsage();
                return 1;
        }

        return 0;
    }

    private static int RunServer(DisplayController display)
    {
        Console.Error.WriteLine(
            "Customer display helper started in simulation mode."
        );

        string? line;

        while ((line = Console.ReadLine()) != null)
        {
            try
            {
                using JsonDocument document = JsonDocument.Parse(line);

                JsonElement root = document.RootElement;

                string command = root
                    .GetProperty("command")
                    .GetString()?
                    .ToLowerInvariant() ?? "";

                switch (command)
                {
                    case "welcome":
                        display.ShowWelcome();
                        break;

                    case "total":
                        if (!root.TryGetProperty(
                                "totalLbp", out JsonElement totalElement) ||
                            !totalElement.TryGetDecimal(out decimal totalLbp) ||
                            totalLbp < 0)
                        {
                            throw new ArgumentException(
                                "Invalid total amount."
                            );
                        }

                        display.ShowCurrentTotal(totalLbp);
                        break;

                    case "thank-you":
                        display.ShowThankYou();
                        break;

                    case "clear":
                        display.Clear();
                        break;

                    case "shutdown":
                        Console.WriteLine(
                            JsonSerializer.Serialize(new
                            {
                                success = true,
                                message = "Helper shutting down."
                            })
                        );

                        Console.Out.Flush();
                        return 0;

                    default:
                        throw new ArgumentException(
                            "Unknown display command."
                        );
                }

                Console.WriteLine(
                    JsonSerializer.Serialize(new
                    {
                        success = true,
                        command
                    })
                );

                Console.Out.Flush();
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.Message);

                Console.WriteLine(
                    JsonSerializer.Serialize(new
                    {
                        success = false,
                        error = ex.Message
                    })
                );

                Console.Out.Flush();
            }
        }

        return 0;
    }

    private static int TestConnection(string[] args)
    {
        if (args.Length < 2)
        {
            Console.WriteLine(
                "Usage: CustomerDisplayHelper.exe connect-test <COM>"
            );
            return 1;
        }

        string selectedPort = args[1].ToUpperInvariant();

        if (!SerialDisplayConnection.GetAvailablePorts()
                .Contains(selectedPort, StringComparer.OrdinalIgnoreCase))
        {
            Console.WriteLine(
                $"Port {selectedPort} is not available."
            );
            return 1;
        }

        try
        {
            using var connection = new SerialDisplayConnection();

            Console.WriteLine($"Opening {selectedPort}...");

            connection.Open(selectedPort, 9600);

            Console.WriteLine("Connection opened successfully.");

            connection.Close();

            Console.WriteLine("Connection closed safely.");

            return 0;
        }
        catch (Exception ex)
        {
            Console.WriteLine($"Connection failed: {ex.Message}");
            return 1;
        }
    }

    private static void ShowUsage()
    {
        Console.WriteLine("Al-Mojtaba Customer Display Helper");
        Console.WriteLine();
        Console.WriteLine("Commands:");
        Console.WriteLine("  serve");
        Console.WriteLine("  welcome");
        Console.WriteLine("  total <totalLbp>");
        Console.WriteLine("  payment <totalLbp>");
        Console.WriteLine("  thank-you");
        Console.WriteLine("  clear");
        Console.WriteLine("  test");
        Console.WriteLine("  ports");
        Console.WriteLine("  connect-test <COM>");
    }
}
