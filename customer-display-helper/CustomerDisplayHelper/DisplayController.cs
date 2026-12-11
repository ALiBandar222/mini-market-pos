namespace CustomerDisplayHelper;

public sealed class DisplayController : IDisposable
{
    private readonly SerialDisplayConnection _connection = new();

    private void EnsureConnected()
    {
        if (!_connection.IsOpen)
        {
            _connection.Open("COM2", 9600);
        }
    }

    private void ShowMessage(byte[] message)
    {
        EnsureConnected();

        _connection.Write(
            Dsp800Protocol.BuildClearCommand()
        );

        _connection.Write(message);
    }

    public void ShowWelcome()
    {
        ShowMessage(Dsp800Protocol.BuildWelcomeMessage());
    }

    public void ShowCurrentTotal(decimal totalLbp)
    {
        ShowMessage(
            Dsp800Protocol.BuildPaymentMessage(totalLbp)
        );
    }

    public void ShowThankYou()
    {
        ShowMessage(Dsp800Protocol.BuildThankYouMessage());
    }

    public void Clear()
    {
        EnsureConnected();

        _connection.Write(
            Dsp800Protocol.BuildClearCommand()
        );
    }

    public void Dispose()
    {
        _connection.Dispose();
    }
}