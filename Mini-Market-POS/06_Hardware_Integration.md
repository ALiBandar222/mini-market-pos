# 06 - Hardware Integration

## 1. Overview

The application integrates with two external hardware systems:

1. Thermal receipt printer.
2. Customer-facing serial display.

Both integrations use separate C# helper applications.

The Electron application can manage hardware operations through external helper processes.

Main source projects:

- printer-helper/PrinterHelper/
- customer-display-helper/CustomerDisplayHelper/

## 2. Receipt Printer Integration

### 2.1 Hardware

The configured receipt printer is an Xprinter XP-80 thermal printer.

The integration uses:
- C#.
- .NET 10 Windows.
- Native printer SDK.
- USB communication.
- Image-based receipt printing.

### 2.2 Printer Helper Architecture

Source:

`printer-helper/PrinterHelper/Program.cs`

The helper communicates with the printer through P/Invoke declarations.

The native library is:

`printer.sdk.dll`

The helper exposes native functions for:
- Printer discovery.
- Printer creation.
- Port opening and closing.
- Printer initialization.
- Image printing.
- Paper feeding.
- Paper cutting.
- Cash drawer activation.
- Printer handle release.

### 2.3 Printer Discovery

The helper uses the SDK ListPrinters function.

The discovery procedure:
1. Requests the required printer information buffer size.
2. Allocates unmanaged memory.
3. Retrieves the discovered printer list.
4. Validates the returned buffer size.
5. Reads the printer model and port information.
6. Selects the first discovered printer.

The selected USB connection is constructed using:

`USB,<PortNumber>`

The printer helper creates a native printer instance and opens the selected USB port.

### 2.4 Printing Workflow

The printing sequence is:

1. Validate the receipt image path.
2. Discover available USB printers.
3. Select the first discovered printer.
4. Create a printer instance.
5. Open the USB port.
6. Initialize the printer.
7. Send the receipt image using PrintImageW.
8. Feed one paper line.
9. Cut the paper using CutPaperWithDistance.
10. Close the printer port.
11. Release the native printer handle.

Each major operation returns a result code.

A non-zero result is treated as an error.

The helper uses a finally block to release resources even when printing fails.

### 2.5 Image-Based Receipt Printing

The printer helper accepts a receipt image path.

It sends the image to the native SDK through:

`PrintImageW(printer, imagePath, scaleMode)`

The helper currently uses scale mode 0.

The receipt rendering and image creation happen outside this C# helper. The helper is responsible for sending the generated image to the printer.

This separates receipt layout generation from physical printing.

### 2.6 Paper Feeding and Cutting

After the receipt image is sent:

- FeedLine is called with one line.
- CutPaperWithDistance is called with distance 1.

The helper reports success only when the printing, feeding and cutting operations return successful results.

### 2.7 Printer Cash Drawer Integration

The helper exposes the native OpenCashDrawer SDK function.

A separate diagnostic command is available:

`drawer-test <pinMode> <onTime> <ofTime>`

The command validates:
- Pin mode between 0 and 1.
- Non-negative pulse values.
- End pulse not earlier than start pulse.

This allows testing the physical cash drawer independently of normal receipt printing.

### 2.8 Printer Diagnostics

The helper includes a release-test operation.

It creates a printer instance and tests releasing the native handle without opening the USB connection.

This helps isolate native handle management problems from printer communication problems.

## 3. Printer SDK Dependency

The printer integration depends on:

`printer.sdk.dll`

The SDK is a third-party native dependency.

Its original redistribution license and documentation have not yet been verified.

The SDK files are excluded from the public GitHub source repository pending licensing review.

### Dependency Restoration

Before rebuilding the printer helper or preparing a new deployment package, the required SDK must be obtained from an authorized source.

The dependency must be restored in the expected SDK directory and its native architecture must match the application target.

The printer helper targets:
- Windows x64.
- .NET 10.
- Self-contained deployment.

The SDK DLL must also be included in the runtime output.

A working deployed printer helper must not be assumed reproducible from the public repository until this dependency has been restored.

## 4. Customer Display Integration

### 4.1 Architecture

Source directory:

`customer-display-helper/CustomerDisplayHelper/`

The display helper is implemented in C#.

Its main components are:

| Source file | Responsibility |
|---|---|
| Program.cs | Command handling and server loop |
| DisplayController.cs | Display operations |
| Dsp800Protocol.cs | Display command formatting |
| SerialDisplayConnection.cs | Serial communication |

### 4.2 Serial Communication

The SerialDisplayConnection class uses System.IO.Ports.

The default connection configuration is:

| Parameter | Value |
|---|---|
| Port | COM2 |
| Baud rate | 9600 |
| Data bits | 8 |
| Parity | None |
| Stop bits | 1 |
| Handshake | None |
| Read timeout | 1000 ms |
| Write timeout | 2000 ms |
| DTR | Disabled |
| RTS | Disabled |

The helper also supports listing available serial ports and testing a selected COM port.

### 4.3 Connection Management

The serial connection class provides:
- Available port discovery.
- Connection opening.
- Byte transmission.
- Connection closing.
- Resource disposal.

The connection is protected against attempts to open an already-open port.

If opening a port fails, its resources are disposed.

### 4.4 DSP-800 Protocol Implementation

The protocol implementation is located in:

`Dsp800Protocol.cs`

Protocol identifier:

`DSP800`

The implementation defines:
- 20 characters per line.
- 40 characters per complete two-line message.

Messages are encoded using ASCII.

Long lines are truncated to 20 characters.

Short lines are centered and padded to the required width.

### 4.5 Display Commands

The helper supports these display operations:

| Command | Purpose |
|---|---|
| Welcome | Displays the welcome message |
| Total | Displays the current transaction total |
| Thank-you | Displays the completion message |
| Clear | Clears the display |
| Payment | Alias for total |

The total is formatted as an LBP amount.

### 4.6 Display Message Transmission

The DisplayController performs the following sequence:

1. Ensures the serial connection is open.
2. Sends the display clear command.
3. Builds the requested two-line message.
4. Sends the message bytes through the serial connection.

The connection is disposed when the controller is disposed.

### 4.7 Command-Line Operation

The helper supports the following commands:

- serve
- welcome
- total
- payment
- thank-you
- clear
- test
- ports
- connect-test

The connect-test command checks whether a selected serial port can be opened and safely closed.

### 4.8 Persistent Server Communication

The serve command runs a persistent standard-input command loop.

It reads JSON messages and supports:
- welcome
- total
- thank-you
- clear
- shutdown

The helper returns JSON success or error responses through standard output.

Diagnostic messages are written to standard error.

This allows another application process to communicate with the helper using structured commands.

## 5. Display Protocol Verification Status

The protocol class currently exposes:

`Dsp800Protocol.IsVerified = false`

Therefore, the implementation must not be described as independently verified against the physical display manufacturer's protocol specification.

The actual display hardware and protocol should be tested together before production deployment.

The implementation uses a fixed COM2 connection in DisplayController.

The serial port should be confirmed on the final deployment computer.

The server startup message also identifies simulation mode. The exact runtime behavior should be confirmed during integration testing rather than assuming that the server message proves a physical display connection.

## 6. Hardware Deployment Resources

The Electron Builder configuration includes separate runtime resource directories:

- resources/printer-helper/
- resources/customer-display/

The helper executables and their required runtime dependencies must be present in these directories when preparing the packaged Windows application.

The source projects and packaged runtime files serve different purposes.

Source projects are used for maintenance and rebuilding.

Runtime resources are used by the packaged application.

## 7. Hardware Error Handling

### Printer

The printer helper reports errors for:
- Missing receipt image.
- No discovered USB printer.
- Invalid printer discovery buffer.
- Printer creation failure.
- USB port opening failure.
- Printer initialization failure.
- Image printing failure.
- Paper feeding failure.
- Paper cutting failure.
- Cash drawer command failure.

The helper returns a non-zero exit code when an operation fails.

### Customer Display

The display helper reports errors for:
- Missing or invalid commands.
- Invalid total values.
- Unavailable serial ports.
- Serial connection failures.
- Writes attempted without an open connection.
- Invalid JSON commands.

The server returns structured success or error responses.

## 8. Hardware Testing Requirements

The following tests should be performed on the actual deployment hardware:

### Receipt Printer
- USB printer discovery.
- Correct printer selection.
- Printer initialization.
- Receipt image rendering.
- Full receipt printing.
- Paper feeding.
- Paper cutting.
- Repeated receipt printing.
- Printer connection failure.
- Cash drawer opening.
- Native handle cleanup.

### Customer Display
- Serial port discovery.
- COM port connection.
- Welcome message.
- Current total display.
- Thank-you message.
- Clear command.
- Persistent server communication.
- Reconnection after failure.
- Correct text alignment and character handling.

### Combined Hardware
- Printing while updating the customer display.
- Multiple consecutive transactions.
- Display and printer failure handling.
- Application startup and shutdown with both devices connected.

## 9. Licensing and Maintenance

The native printer SDK must remain a separately managed dependency until its redistribution rights are established.

The public repository should retain:
- Printer helper source code.
- Customer display helper source code.
- Build configuration.
- Hardware integration documentation.

It should not contain third-party binary SDK files without verified redistribution permission.

Any future replacement SDK must be evaluated for:
- Windows compatibility.
- x64 architecture.
- Supported printer models.
- Image printing.
- Paper feeding.
- Cutting.
- Cash drawer control.

## 10. Verification Status and Limitations

The source code inspection confirms that both helper applications contain their respective hardware communication implementations.

However, source code inspection alone does not prove successful operation on every deployment computer.

The following items remain subject to physical verification:

- Printer SDK licensing and restoration.
- Printer compatibility with the installed native SDK.
- Complete receipt printing and cutting.
- Cash drawer pulse configuration.
- DSP-800 protocol compatibility.
- Actual customer display connection.
- COM port availability.
- Simultaneous hardware operation.

The customer display protocol is explicitly marked unverified in the source code.

The printer SDK redistribution rights also remain unresolved.

These limitations must be addressed before considering the hardware integration fully verified for production deployment.
