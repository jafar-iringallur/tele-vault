package app.televault;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Lets the web layer start and stop the "transfer in progress" service. */
@CapacitorPlugin(name = "TransferService")
public class TransferServicePlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        if (Boolean.TRUE.equals(call.getBoolean("active", false))) {
            TransferService.start(getContext(), call.getString("text", "Transferring files…"));
        } else {
            TransferService.stop(getContext());
        }
        call.resolve();
    }
}
