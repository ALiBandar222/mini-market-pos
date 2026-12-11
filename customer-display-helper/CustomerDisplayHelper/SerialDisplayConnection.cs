using System.IO.Ports;

namespace CustomerDisplayHelper;

public sealed class SerialDisplayConnection : IDisposable
{
    private SerialPort? _port;

    public bool IsOpen => _port?.IsOpen == true;

    public static string[] GetAvailablePorts()
    {
        return SerialPort.GetPortNames()
            .OrderBy(name => name)
            .ToArray();
    }

    public void Open(string portName = "COM2", int baudRate = 9600)
    {
        if (IsOpen)
            throw new InvalidOperationException(
                "A serial connection is already open."
            );

        var port = new SerialPort(
            portName,
            baudRate,
            Parity.None,
            8,
            StopBits.One)
        {
            Handshake = Handshake.None,
            ReadTimeout = 1000,
            WriteTimeout = 2000,
            DtrEnable = false,
            RtsEnable = false
        };

        try
        {
            port.Open();
            _port = port;
        }
        catch
        {
            port.Dispose();
            throw;
        }
    }

    public void Write(byte[] data)
    {
        if (!IsOpen || _port == null)
            throw new InvalidOperationException(
                "Customer display is not connected."
            );

        _port.Write(data, 0, data.Length);
    }

    public void Close()
    {
        if (_port == null) return;

        try
        {
            if (_port.IsOpen)
                _port.Close();
        }
        finally
        {
            _port.Dispose();
            _port = null;
        }
    }

    public void Dispose()
    {
        Close();
    }
}