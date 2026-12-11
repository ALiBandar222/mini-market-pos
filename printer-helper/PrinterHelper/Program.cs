
using System;
using System.Runtime.InteropServices;
using System.IO;

namespace PrinterHelper;

internal static class Program
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct PRINTERINFO
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string ModelName;

        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string PortNumber;
    }

    private static class PrinterSdk
    {
        private const string Dll = "printer.sdk.dll";

   [DllImport(Dll, CallingConvention = CallingConvention.Cdecl,
    CharSet = CharSet.Auto)]
public static extern int PrinterCreator(
    ref IntPtr printer,
    string model
);

        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
        public static extern int ListPrinters(
            IntPtr buffer,
            uint size,
            out uint needSize
        );
        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl,
            CharSet = CharSet.Auto)]
        public static extern int OpenPort(
            IntPtr printer,
            string port
        );

        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
        public static extern int ClosePort(IntPtr printer);

        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
        public static extern int ReleasePrinter(IntPtr printer);

        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
        public static extern int PrinterInitialize(IntPtr printer);

        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl,
            CharSet = CharSet.Unicode,
            EntryPoint = "PrintImageW")]
        public static extern int PrintImageW(
            IntPtr printer,
            [MarshalAs(UnmanagedType.LPWStr)] string imagePath,
            int scaleMode
        );

        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
        public static extern int FeedLine(
            IntPtr printer,
            int lines
        );

        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
        public static extern int CutPaperWithDistance(
            IntPtr printer,
            int distance
        );

        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
public static extern int CutPaper(
    IntPtr printer,
    int cutMode
);


        [DllImport(Dll, CallingConvention = CallingConvention.Cdecl)]
public static extern int OpenCashDrawer(
    IntPtr printer,
    int pinMode,
    int onTime,
    int ofTime
);
    }

    private static int Main(string[] args)
    {
        IntPtr printer = IntPtr.Zero;
        IntPtr buffer = IntPtr.Zero;
        bool portOpened = false;
        int exitCode = 1;

        try
        {
            Console.WriteLine("==================================");
            Console.WriteLine(" AL-MOJТABA DIRECT USB PRINT");
            Console.WriteLine("==================================");

            // STEP 1: Validate image argument.
          
// Determine the requested operation.

bool drawerTest =
    args.Length > 0 &&
    args[0].Equals("drawer-test",
        StringComparison.OrdinalIgnoreCase);

bool releaseTest =
    args.Length > 0 &&
    args[0].Equals("release-test",
        StringComparison.OrdinalIgnoreCase);

string imagePath = string.Empty;

if (!drawerTest && !releaseTest)
{
    if (args.Length < 1 || string.IsNullOrWhiteSpace(args[0]))
    {
        throw new ArgumentException(
            "Usage: PrinterHelper.exe <image-path>"
        );
    }

    imagePath = Path.GetFullPath(args[0]);

    if (!File.Exists(imagePath))
    {
        throw new FileNotFoundException(
            "Receipt image not found.",
            imagePath
        );
    }

    Console.WriteLine($"Receipt image: {imagePath}");
}


            // STEP 2: Discover USB printer.
            Console.WriteLine("\nSearching for USB printers...");

            int discoveryResult = PrinterSdk.ListPrinters(
                IntPtr.Zero,
                0,
                out uint requiredSize
            );

            Console.WriteLine($"Discovery result: {discoveryResult}");
            Console.WriteLine($"Required buffer: {requiredSize}");

            // -19 means the initial buffer was too small.
            if (requiredSize == 0)
            {
                throw new Exception("No USB printers discovered.");
            }

            buffer = Marshal.AllocHGlobal(
                checked((int)requiredSize)
            );

            int listResult = PrinterSdk.ListPrinters(
                buffer,
                requiredSize,
                out uint actualSize
            );

            Console.WriteLine($"ListPrinters result: {listResult}");

            if (listResult != 0)
            {
                throw new Exception(
                    $"Printer discovery failed: {listResult}"
                );
            }

            int structSize = Marshal.SizeOf<PRINTERINFO>();

            if (actualSize < (uint)structSize ||
                actualSize % (uint)structSize != 0)
            {
                throw new Exception(
                    $"Unexpected printer information size: {actualSize}"
                );
            }

            int count = checked(
                (int)(actualSize / (uint)structSize)
            );

            Console.WriteLine($"Printers discovered: {count}");

            if (count == 0)
            {
                throw new Exception("No printers found.");
            }

            // Select the first discovered printer.
            PRINTERINFO selectedPrinter =
                Marshal.PtrToStructure<PRINTERINFO>(buffer);

            Console.WriteLine("\nSelected printer:");
            Console.WriteLine($"Model: {selectedPrinter.ModelName}");
            Console.WriteLine($"Port: {selectedPrinter.PortNumber}");

            if (string.IsNullOrWhiteSpace(selectedPrinter.PortNumber))
            {
                throw new Exception("Printer USB port is empty.");
            }

            // STEP 3: Create printer instance.
            Console.WriteLine("\nCreating printer instance...");

          int createResult = PrinterSdk.PrinterCreator(
    ref printer,
    ""
);

            Console.WriteLine($"PrinterCreator: {createResult}");

        Console.WriteLine(
    $"Native printer handle: 0x{printer.ToInt64():X}"
);

Console.WriteLine(
    $"Pointer size: {IntPtr.Size} bytes"
);

            if (createResult != 0 || printer == IntPtr.Zero)
            {
                throw new Exception(
                    $"PrinterCreator failed: {createResult}"
                );
            }

// Diagnostic: test releasing a newly created handle.
if (args.Length > 0 &&
    args[0].Equals("release-test", StringComparison.OrdinalIgnoreCase))
{
    Console.WriteLine("\nTesting ReleasePrinter without opening USB...");

    int releaseTestResult = PrinterSdk.ReleasePrinter(printer);

    Console.WriteLine($"ReleasePrinter without OpenPort: {releaseTestResult}");

    // Prevent the finally block from releasing it a second time.
    printer = IntPtr.Zero;

    exitCode = releaseTestResult == 0 ? 0 : 1;
    return exitCode;
}


            // STEP 4: Open USB connection.
            string connection =
                "USB," + selectedPrinter.PortNumber;

            Console.WriteLine("\nOpening USB connection...");
            Console.WriteLine($"Connection: {connection}");

            int openResult = PrinterSdk.OpenPort(
                printer,
                connection
            );

            Console.WriteLine($"OpenPort: {openResult}");

            if (openResult != 0)
            {
                throw new Exception(
                    $"OpenPort failed: {openResult}"
                );
            }

            portOpened = true;

            // STEP 5: Initialize printer.
            Console.WriteLine("\nInitializing printer...");

            int initResult =
                PrinterSdk.PrinterInitialize(printer);

            Console.WriteLine($"PrinterInitialize: {initResult}");

            if (initResult != 0)
            {
                throw new Exception(
                    $"Printer initialization failed: {initResult}"
                );
            }


// Independent physical cash drawer test.
if (args.Length > 0 &&
    args[0].Equals("drawer-test", StringComparison.OrdinalIgnoreCase))
{
    if (args.Length != 4)
    {
        throw new ArgumentException(
            "Usage: PrinterHelper.exe drawer-test <pinMode> <onTime> <ofTime>"
        );
    }

    int pinMode = int.Parse(args[1]);
    int onTime = int.Parse(args[2]);
    int ofTime = int.Parse(args[3]);

    if (pinMode < 0 || pinMode > 1 ||
        onTime < 0 || ofTime < 0 ||
        ofTime < onTime)
    {
        throw new ArgumentException("Invalid cash drawer pulse settings.");
    }

    Console.WriteLine("Testing physical cash drawer...");
    Console.WriteLine($"Pin mode: {pinMode}");
    Console.WriteLine($"Pulse start: {onTime} units");
    Console.WriteLine($"Pulse end: {ofTime} units");

    int drawerResult = PrinterSdk.OpenCashDrawer(
        printer,
        pinMode,
        onTime,
        ofTime
    );

    Console.WriteLine($"OpenCashDrawer: {drawerResult}");

    if (drawerResult != 0)
    {
        throw new Exception(
            $"Cash drawer command failed: {drawerResult}"
        );
    }

    Console.WriteLine("Cash drawer command accepted.");

    exitCode = 0;
    return exitCode;
}


            // STEP 6: Print receipt image.
            Console.WriteLine("\nPrinting receipt image...");

            int imageResult = PrinterSdk.PrintImageW(
                printer,
                imagePath,
                0
            );

            Console.WriteLine($"PrintImageW: {imageResult}");

            if (imageResult != 0)
            {
                throw new Exception(
                    $"Image printing failed: {imageResult}"
                );
            }

            Console.WriteLine("Receipt image sent successfully.");
    // Wait for the printer to process the complete receipt.
    Console.WriteLine("Waiting for printer...");


    // STEP 7: Feed paper.
    Console.WriteLine("\nFeeding paper...");

    int feedResult = PrinterSdk.FeedLine(printer, 1);

    Console.WriteLine($"FeedLine: {feedResult}");

    if (feedResult != 0)
    {
        throw new Exception(
            $"Paper feeding failed: {feedResult}"
        );
    }
// STEP 8: Restore original automatic cutting method.
Console.WriteLine("\nCutting paper...");

int cutResult = PrinterSdk.CutPaperWithDistance(
    printer,
    1
);

Console.WriteLine($"CutPaperWithDistance: {cutResult}");

if (cutResult != 0)
{
    throw new Exception(
        $"Paper cutting failed: {cutResult}"
    );
}           Console.WriteLine("\nSUCCESS!");
Console.WriteLine("Receipt printed, fed and cut.");            exitCode = 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("\nPRINTING ERROR:");
            Console.Error.WriteLine(ex.Message);
            exitCode = 1;
        }
        finally
        {
            if (printer != IntPtr.Zero)
            {
                if (portOpened)
                {
                    int closeResult =
                        PrinterSdk.ClosePort(printer);

                    Console.WriteLine(
                        $"ClosePort: {closeResult}"
                    );
                }

                int releaseResult =
                    PrinterSdk.ReleasePrinter(printer);

                Console.WriteLine(
                    $"ReleasePrinter: {releaseResult}"
                );
            }

            if (buffer != IntPtr.Zero)
            {
                Marshal.FreeHGlobal(buffer);
            }
        }

        return exitCode;
    }
}
