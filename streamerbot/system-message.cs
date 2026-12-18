using System;
using Newtonsoft.Json;

// jexchat: sends the "text" argument to the chat overlay as a system message.
// Run it from any action with Run Action, after a Set Argument sub-action that sets "text".
public class CPHInline
{
    public bool Execute()
    {
        if (!CPH.TryGetArg("text", out string text) || string.IsNullOrWhiteSpace(text))
        {
            CPH.LogWarn("[jexchat] System Message: set a \"text\" argument before running this action.");
            return false;
        }
        CPH.WebsocketBroadcastJson(JsonConvert.SerializeObject(new { jexchat = "system", text = text }));
        return true;
    }
}
