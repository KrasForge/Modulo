package com.modulo;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.WebViewRenderProcess;
import androidx.webkit.WebViewRenderProcessClient;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

import java.io.ByteArrayInputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Serves the sandboxed frames of plugins (docs/architecture/decisions.md, 0014) the way frontend/nginx.conf does:
 * they have no origin, so scripts need a CORS header, and their page is sandboxed whoever shows it.
 */
class PluginFrameClient extends BridgeWebViewClient {
    static final String SANDBOX = "sandbox allow-scripts allow-forms allow-downloads allow-modals";
    private final Bridge bridge;

    PluginFrameClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        WebResourceResponse response = super.shouldInterceptRequest(view, request);
        String path = request.getUrl().getPath();
        if (response == null || path == null || !bridge.getLocalUrl().equals(origin(request))) return response;
        boolean frame = path.equals("/plugin-frame.html");
        // Without this feature Capacitor offers its native bridge to every frame. Then plugins do not run at all.
        if (frame && !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", new HashMap<>(),
                new ByteArrayInputStream(new byte[0]));
        }
        if (!frame && !path.startsWith("/assets/")) return response;
        Map<String, String> headers = new HashMap<>();
        if (response.getResponseHeaders() != null) headers.putAll(response.getResponseHeaders());
        if (frame) headers.put("Content-Security-Policy", SANDBOX);
        else headers.put("Access-Control-Allow-Origin", "*");
        response.setResponseHeaders(headers);
        return response;
    }

    /**
     * The page and all plugins share one process here. If a plugin ends it, Modulo starts again on its overview,
     * not on the view of that plugin. Without this Android would close the app.
     */
    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        super.onRenderProcessGone(view, detail);
        AppCompatActivity activity = bridge.getActivity();
        activity.setIntent(new Intent(Intent.ACTION_VIEW, Uri.parse("com.modulo:/open?route=/app/dashboard"), activity, MainActivity.class));
        activity.recreate();
        return true;
    }

    /** Asks whether to start again when the page does not react to a touch for some seconds. */
    static void watch(WebView view, Activity activity) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_VIEW_RENDERER_CLIENT_BASIC_USAGE)) return;
        WebViewCompat.setWebViewRenderProcessClient(view, new WebViewRenderProcessClient() {
            private AlertDialog question;

            @Override
            public void onRenderProcessUnresponsive(WebView page, WebViewRenderProcess process) {
                if (question != null && question.isShowing() || activity.isFinishing()) return;
                question = new AlertDialog.Builder(activity).setMessage(R.string.not_responding)
                    .setPositiveButton(R.string.start_again, (dialog, which) -> {
                        if (process != null && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_VIEW_RENDERER_TERMINATE)) process.terminate();
                    })
                    .setNegativeButton(R.string.wait_longer, null).show();
            }

            @Override
            public void onRenderProcessResponsive(WebView page, WebViewRenderProcess process) {
                if (question != null) question.dismiss();
            }
        });
    }

    private static String origin(WebResourceRequest request) {
        return request.getUrl().getScheme() + "://" + request.getUrl().getAuthority();
    }
}
