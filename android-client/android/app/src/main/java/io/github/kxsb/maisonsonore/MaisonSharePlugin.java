package io.github.kxsb.maisonsonore;

import android.content.Intent;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "MaisonShare")
public class MaisonSharePlugin extends Plugin {

    private static final String EVENT = "shareReceived";
    private JSObject pending;

    @Override
    public void load() {
        super.load();
        acceptShare(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        acceptShare(intent);
    }

    private synchronized void acceptShare(Intent intent) {
        if (
            intent == null ||
            !Intent.ACTION_SEND.equals(intent.getAction()) ||
            !("text/plain".equals(intent.getType()))
        ) {
            return;
        }

        CharSequence text =
            intent.getCharSequenceExtra(Intent.EXTRA_TEXT);

        if (text == null || text.length() == 0) {
            return;
        }

        JSObject data = new JSObject();
        data.put("text", text.toString());
        data.put("id", String.valueOf(System.nanoTime()));

        if (hasListeners(EVENT)) {
            notifyListeners(EVENT, data);
        } else {
            pending = data;
        }
    }

    @PluginMethod
    public synchronized void consumePendingShare(PluginCall call) {
        JSObject data = pending;
        pending = null;

        // Eviter de rejouer le partage initial
        // lors d'une recreation de l'Activity.
        Intent current = getActivity().getIntent();

        if (
            current != null &&
            Intent.ACTION_SEND.equals(current.getAction())
        ) {
            getActivity().setIntent(
                new Intent(Intent.ACTION_MAIN)
            );
        }

        call.resolve(data != null ? data : new JSObject());
    }
}
