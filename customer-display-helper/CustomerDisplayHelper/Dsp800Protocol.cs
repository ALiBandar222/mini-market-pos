
using System;
using System.Text;

namespace CustomerDisplayHelper;

public static class Dsp800Protocol
{
    public const string ProtocolName = "DSP800";

    public const int CharactersPerLine = 20;
    public const int LineBufferLength = 40;

    public static bool IsVerified => false;

    public static byte[] BuildClearCommand()
    {
        return [0x0C];
    }

    public static byte[] BuildInitializeCommand()
    {
        return [0x1B, 0x40];
    }

    public static byte[] BuildUsaFontCommand()
    {
        return [0x02, 0x05, 0x43, 0x37, 0x03];
    }

    public static byte[] BuildMessage(string line1, string line2)
    {
        byte[] message = new byte[LineBufferLength];

        byte[] firstLine = BuildLine(line1);
        byte[] secondLine = BuildLine(line2);

        Buffer.BlockCopy(firstLine, 0, message, 0, CharactersPerLine);
        Buffer.BlockCopy(secondLine, 0, message, CharactersPerLine, CharactersPerLine);

        return message;
    }

 private static byte[] BuildLine(string text)
{
    if (text == null)
        throw new ArgumentNullException(nameof(text));

    text = text.Length > CharactersPerLine
        ? text[..CharactersPerLine]
        : text;

    string centered = text
        .PadLeft((CharactersPerLine + text.Length) / 2)
        .PadRight(CharactersPerLine);

    return Encoding.ASCII.GetBytes(centered);
}

    public static byte[] BuildWelcomeMessage()
    {
        return BuildMessage("WELCOME TO", "AL-MOJTABA");
    }

    public static byte[] BuildPaymentMessage(decimal totalLbp)
    {
        return BuildMessage(
            "CURRENT TOTAL",
            $"{totalLbp:N0} LBP"
        );
    }

    public static byte[] BuildThankYouMessage()
    {
        return BuildMessage(
            "THANK YOU!",
            "HAVE A NICE DAY"
        );
    }
}
