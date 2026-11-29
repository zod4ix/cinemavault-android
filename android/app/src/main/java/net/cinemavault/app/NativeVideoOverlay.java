package net.cinemavault.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Hardware-accelerated native Media3 ExoPlayer overlay for Smart TVs, Projectors & Android devices.
 * Renders directly onto a SurfaceView while hiding WebView compositing overhead.
 */
public class NativeVideoOverlay {

    public interface Listener {
        void onProgress(double currentSec, double durationSec, boolean isPlaying);
        void onClosed(double currentSec, double durationSec, boolean fallbackToWeb);
        void onSilentHide();
        void onError(String message);
        void onQualitySelected(String quality);
        void onServerSelected(String serverId);
    }

    private final Activity activity;
    private final FrameLayout rootContainer;
    private final PlayerView playerView;
    private final LinearLayout topBar;
    private final TextView titleView;
    private final TextView subtitleView;
    private final TextView osdView;
    private final ProgressBar loadingSpinner;
    private final Button backBtn;
    private final Button qualityBtn;
    private final Button audioBtn;
    private final Button subBtn;
    private final Button serverBtn;
    private final Button aspectBtn;
    private final Button webFallbackBtn;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Listener listener;

    private ExoPlayer player;
    private DefaultTrackSelector trackSelector;
    private volatile boolean isShowing = false;
    private boolean isLive = false;
    private boolean appliedInitialTracks = false;
    private boolean sawBackDown = false;
    private long activeSessionId = 0L;
    private long shownAtUptimeMs = 0L;

    private int preferredAudioIndex = -1;
    private volatile String preferredAudioLang = "uk";
    private String preferredQuality = "auto";
    private String currentUrl = "";
    private double currentStartSec = 0.0;
    private String currentReferer = "";
    private boolean retriedWithoutSubtitles = false;
    private boolean hasSubtitlesAttached = false;

    private final List<String> audioLabels = new ArrayList<>();
    private final List<ServerEntry> serverEntries = new ArrayList<>();
    private String activeServerId = "";
    private int currentResizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT;

    private static class ServerEntry {
        final String id;
        final String name;
        final String badge;

        ServerEntry(String id, String name, String badge) {
            this.id = id;
            this.name = name;
            this.badge = badge;
        }
    }

    public void setPreferredAudioLang(String lang) {
        if (TextUtils.isEmpty(lang)) return;
        String norm = lang.trim().toLowerCase(Locale.US);
        if ("ua".equals(norm)) norm = "uk";
        if ("uk".equals(norm) || "en".equals(norm) || "pl".equals(norm) || "es".equals(norm) || "ru".equals(norm)) {
            this.preferredAudioLang = norm;
        }
    }

    public void setPreferredQuality(String quality) {
        String norm = normalizeQuality(quality);
        this.preferredQuality = norm;
        mainHandler.post(() -> {
            updateQualityButtonLabel();
            if (isShowing && player != null && trackSelector != null) {
                applyPreferredVideoQuality();
            }
        });
    }

    private static String normalizeQuality(String raw) {
        if (TextUtils.isEmpty(raw)) return "auto";
        String q = raw.trim().toLowerCase(Locale.US);
        if (q.contains("4k") || q.contains("2160")) return "4K";
        if (q.contains("1080")) return "1080p";
        if (q.contains("720")) return "720p";
        if (q.contains("480")) return "480p";
        return "auto";
    }

    private final Runnable progressTicker = new Runnable() {
        @Override
        public void run() {
            if (!isShowing || player == null) return;
            double curSec = Math.max(0.0, player.getCurrentPosition() / 1000.0);
            long durMs = player.getDuration();
            double durSec = durMs > 0 ? durMs / 1000.0 : 0.0;
            listener.onProgress(curSec, durSec, player.isPlaying());
            mainHandler.postDelayed(this, 2000);
        }
    };

    private final Runnable hideOsdTask = new Runnable() {
        @Override
        public void run() {
            osdView.setVisibility(View.GONE);
        }
    };

    public NativeVideoOverlay(Activity activity, Listener listener) {
        this.activity = activity;
        this.listener = listener;

        rootContainer = new FrameLayout(activity);
        rootContainer.setBackgroundColor(Color.BLACK);
        rootContainer.setVisibility(View.GONE);
        rootContainer.setFocusable(true);
        rootContainer.setFocusableInTouchMode(true);

        playerView = new PlayerView(activity);
        playerView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        playerView.setBackgroundColor(Color.BLACK);
        playerView.setUseController(true);
        playerView.setControllerAutoShow(true);
        playerView.setControllerShowTimeoutMs(4000);
        playerView.setControllerHideOnTouch(true);
        playerView.setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        playerView.setKeepScreenOn(true);
        rootContainer.addView(playerView);

        // Top HUD Bar (2 clean rows so title & all buttons never clip on phones, TVs, or projectors)
        topBar = new LinearLayout(activity);
        topBar.setOrientation(LinearLayout.VERTICAL);
        int padH = dp(14);
        int padV = dp(10);
        topBar.setPadding(padH, padV, padH, dp(14));
        GradientDrawable topGrad = new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[] { Color.parseColor("#EB07090E"), Color.parseColor("#8807090E"), Color.TRANSPARENT }
        );
        topBar.setBackground(topGrad);

        LinearLayout headerRow = new LinearLayout(activity);
        headerRow.setOrientation(LinearLayout.HORIZONTAL);
        headerRow.setGravity(Gravity.CENTER_VERTICAL);

        backBtn = createHudButton("← Назад", Color.parseColor("#33FFFFFF"));
        LinearLayout.LayoutParams backLp = (LinearLayout.LayoutParams) backBtn.getLayoutParams();
        backLp.setMarginStart(0);
        backBtn.setLayoutParams(backLp);
        backBtn.setOnClickListener(v -> close(false));

        LinearLayout titleBox = new LinearLayout(activity);
        titleBox.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
            0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f
        );
        titleParams.setMargins(dp(12), 0, dp(8), 0);
        titleBox.setLayoutParams(titleParams);

        titleView = new TextView(activity);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);

        subtitleView = new TextView(activity);
        subtitleView.setTextColor(Color.parseColor("#94A3B8"));
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        subtitleView.setSingleLine(true);
        subtitleView.setEllipsize(TextUtils.TruncateAt.END);

        titleBox.addView(titleView);
        titleBox.addView(subtitleView);

        headerRow.addView(backBtn);
        headerRow.addView(titleBox);
        topBar.addView(headerRow);

        HorizontalScrollView actionScroll = new HorizontalScrollView(activity);
        actionScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout.LayoutParams scrollLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        scrollLp.topMargin = dp(8);
        actionScroll.setLayoutParams(scrollLp);

        LinearLayout actionRow = new LinearLayout(activity);
        actionRow.setOrientation(LinearLayout.HORIZONTAL);
        actionRow.setGravity(Gravity.CENTER_VERTICAL);

        qualityBtn = createHudButton("🎬 Авто", Color.parseColor("#CC059669"));
        LinearLayout.LayoutParams qLp = (LinearLayout.LayoutParams) qualityBtn.getLayoutParams();
        qLp.setMarginStart(0);
        qualityBtn.setLayoutParams(qLp);
        qualityBtn.setOnClickListener(v -> showQualityDialog());

        audioBtn = createHudButton("🎙 Озвучка", Color.parseColor("#CC1D4ED8"));
        audioBtn.setOnClickListener(v -> showAudioDialog());

        subBtn = createHudButton("💬 Субтитри", Color.parseColor("#44FFFFFF"));
        subBtn.setOnClickListener(v -> showSubtitleDialog());

        serverBtn = createHudButton("📡 Сервер", Color.parseColor("#B37C3AED"));
        serverBtn.setOnClickListener(v -> showServerDialog());

        aspectBtn = createHudButton("🖵 Екран", Color.parseColor("#44FFFFFF"));
        aspectBtn.setOnClickListener(v -> cycleAspectMode());

        webFallbackBtn = createHudButton("🌐 Веб-плеєр", Color.parseColor("#44FFFFFF"));
        webFallbackBtn.setOnClickListener(v -> close(true));

        actionRow.addView(qualityBtn);
        actionRow.addView(audioBtn);
        actionRow.addView(subBtn);
        actionRow.addView(serverBtn);
        actionRow.addView(aspectBtn);
        actionRow.addView(webFallbackBtn);
        actionScroll.addView(actionRow);
        topBar.addView(actionScroll);

        FrameLayout.LayoutParams topParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP
        );
        rootContainer.addView(topBar, topParams);

        // Center OSD feedback pill
        osdView = new TextView(activity);
        osdView.setTextColor(Color.WHITE);
        osdView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        osdView.setTypeface(Typeface.DEFAULT_BOLD);
        osdView.setPadding(dp(18), dp(10), dp(18), dp(10));
        GradientDrawable osdBg = new GradientDrawable();
        osdBg.setColor(Color.parseColor("#D90B101D"));
        osdBg.setCornerRadius(dp(24));
        osdBg.setStroke(dp(1), Color.parseColor("#44FFFFFF"));
        osdView.setBackground(osdBg);
        osdView.setVisibility(View.GONE);
        FrameLayout.LayoutParams osdParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER_HORIZONTAL | Gravity.TOP
        );
        osdParams.topMargin = dp(104);
        rootContainer.addView(osdView, osdParams);

        // Initial buffering spinner
        loadingSpinner = new ProgressBar(activity);
        loadingSpinner.setIndeterminate(true);
        FrameLayout.LayoutParams spinParams = new FrameLayout.LayoutParams(
            dp(54), dp(54), Gravity.CENTER
        );
        rootContainer.addView(loadingSpinner, spinParams);

        playerView.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) visibility -> {
            topBar.setVisibility(visibility == View.VISIBLE ? View.VISIBLE : View.GONE);
        });
    }

    public View getRootView() {
        return rootContainer;
    }

    public boolean isShowing() {
        return isShowing;
    }

    private int dp(int val) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, val, activity.getResources().getDisplayMetrics()
        ));
    }

    private Button createHudButton(String text, int bgColor) {
        Button btn = new Button(activity);
        btn.setText(text);
        btn.setAllCaps(false);
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setPadding(dp(12), dp(6), dp(12), dp(6));
        btn.setMinimumHeight(dp(36));
        btn.setMinimumWidth(0);
        btn.setFocusable(true);
        btn.setFocusableInTouchMode(false);

        GradientDrawable normal = new GradientDrawable();
        normal.setColor(bgColor);
        normal.setCornerRadius(dp(10));
        normal.setStroke(dp(1), Color.parseColor("#33FFFFFF"));

        GradientDrawable focused = new GradientDrawable();
        focused.setColor(Color.parseColor("#DC2626"));
        focused.setCornerRadius(dp(10));
        focused.setStroke(dp(2), Color.WHITE);

        android.graphics.drawable.StateListDrawable states = new android.graphics.drawable.StateListDrawable();
        states.addState(new int[] { android.R.attr.state_focused }, focused);
        states.addState(new int[] { android.R.attr.state_pressed }, focused);
        states.addState(new int[] {}, normal);
        btn.setBackground(states);

        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        lp.setMarginStart(dp(8));
        btn.setLayoutParams(lp);
        return btn;
    }

    private void updateQualityButtonLabel() {
        if ("4K".equals(preferredQuality)) {
            qualityBtn.setText("🎬 4K HDR");
        } else if ("1080p".equals(preferredQuality)) {
            qualityBtn.setText("🎬 1080p");
        } else if ("720p".equals(preferredQuality)) {
            qualityBtn.setText("🎬 720p");
        } else if ("480p".equals(preferredQuality)) {
            qualityBtn.setText("🎬 480p");
        } else {
            qualityBtn.setText("🎬 Якість: Авто");
        }
    }

    public void showAndPlay(String url, String title, String subtitle, double startSeconds,
                            String referer, String audioLabelsJson, int preferredAudioIdx,
                            String subtitlesJson, boolean liveStream, boolean isTvDevice,
                            String qualityPref, String serversJson, String currentServerId) {
        final long sessionToken;
        synchronized (this) {
            activeSessionId++;
            sessionToken = activeSessionId;
        }

        mainHandler.post(() -> {
            if (sessionToken != activeSessionId) return;

            releasePlayerOnly();

            isShowing = true;
            isLive = liveStream;
            appliedInitialTracks = false;
            sawBackDown = false;
            shownAtUptimeMs = SystemClock.uptimeMillis();
            preferredAudioIndex = preferredAudioIdx;
            preferredQuality = normalizeQuality(qualityPref);
            currentUrl = url;
            currentStartSec = startSeconds;
            currentReferer = referer != null ? referer : "";
            retriedWithoutSubtitles = false;
            activeServerId = currentServerId != null ? currentServerId : "";

            audioLabels.clear();
            if (!TextUtils.isEmpty(audioLabelsJson)) {
                try {
                    JSONArray arr = new JSONArray(audioLabelsJson);
                    for (int i = 0; i < arr.length(); i++) {
                        audioLabels.add(arr.optString(i, "Доріжка " + (i + 1)));
                    }
                } catch (Exception ignored) {}
            }

            serverEntries.clear();
            if (!TextUtils.isEmpty(serversJson)) {
                try {
                    JSONArray sArr = new JSONArray(serversJson);
                    for (int i = 0; i < sArr.length(); i++) {
                        JSONObject o = sArr.optJSONObject(i);
                        if (o == null) continue;
                        String sId = o.optString("id", "");
                        String sName = o.optString("name", "");
                        String sBadge = o.optString("badge", "");
                        if (!sId.isEmpty() && !sName.isEmpty()) {
                            serverEntries.add(new ServerEntry(sId, sName, sBadge));
                        }
                    }
                } catch (Exception ignored) {}
            }

            titleView.setText(TextUtils.isEmpty(title) ? "CinemaVault PRO" : title);
            subtitleView.setText(subtitle != null ? subtitle : "");
            subtitleView.setVisibility(TextUtils.isEmpty(subtitle) ? View.GONE : View.VISIBLE);
            audioBtn.setVisibility(liveStream && audioLabels.isEmpty() ? View.GONE : View.VISIBLE);
            serverBtn.setVisibility(serverEntries.size() > 1 ? View.VISIBLE : View.GONE);
            webFallbackBtn.setVisibility(liveStream ? View.GONE : View.VISIBLE);
            updateQualityButtonLabel();

            loadingSpinner.setVisibility(View.VISIBLE);
            rootContainer.setVisibility(View.VISIBLE);
            rootContainer.bringToFront();

            startExoPlayerInstance(url, startSeconds, currentReferer, subtitlesJson, liveStream, sessionToken);
        });
    }

    private void startExoPlayerInstance(String url, double startSeconds, String referer,
                                        String subtitlesJson, boolean liveStream, long sessionToken) {
        if (sessionToken != activeSessionId) return;

        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(12000, 45000, 750, 1500)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build();

        // NOTE: Avoid tunneled playback mode on TV/Projectors!
        // Budget/Android projectors (Allwinner HY300/HY320, Rockchip, Amlogic) often report Leanback
        // while failing MediaCodec tunneled playback. Standard SurfaceView MediaCodec is 60FPS & universal.
        trackSelector = new DefaultTrackSelector(activity);
        DefaultTrackSelector.Parameters.Builder paramBuilder = trackSelector.buildUponParameters()
            .setPreferredAudioLanguage(preferredAudioLang);
        applyQualityConstraintToBuilder(paramBuilder, preferredQuality);
        trackSelector.setParameters(paramBuilder);

        Map<String, String> headers = new HashMap<>();
        headers.put(
            "User-Agent",
            "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        );
        if (!TextUtils.isEmpty(referer) && (referer.startsWith("http://") || referer.startsWith("https://"))) {
            headers.put("Referer", referer);
            try {
                Uri refUri = Uri.parse(referer);
                if (refUri.getScheme() != null && refUri.getHost() != null) {
                    headers.put("Origin", refUri.getScheme() + "://" + refUri.getHost());
                }
            } catch (Exception ignored) {}
        }

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
            .setDefaultRequestProperties(headers)
            .setConnectTimeoutMs(12000)
            .setReadTimeoutMs(15000)
            .setAllowCrossProtocolRedirects(true);

        player = new ExoPlayer.Builder(activity)
            .setLoadControl(loadControl)
            .setTrackSelector(trackSelector)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(httpFactory))
            .build();

        playerView.setPlayer(player);

        MediaItem.Builder itemBuilder = new MediaItem.Builder().setUri(Uri.parse(url));
        if (url.contains(".m3u8")) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8);
        }

        hasSubtitlesAttached = false;
        if (!TextUtils.isEmpty(subtitlesJson)) {
            try {
                JSONArray subArr = new JSONArray(subtitlesJson);
                List<MediaItem.SubtitleConfiguration> subs = new ArrayList<>();
                for (int i = 0; i < subArr.length(); i++) {
                    JSONObject o = subArr.optJSONObject(i);
                    if (o == null) continue;
                    String sUrl = o.optString("url", "");
                    String sName = o.optString("name", "Subtitles " + (i + 1));
                    if (!sUrl.startsWith("http")) continue;
                    String lang = sName.toLowerCase(Locale.US).contains("укр") ? "uk"
                        : sName.toLowerCase(Locale.US).contains("eng") ? "en" : "und";
                    subs.add(new MediaItem.SubtitleConfiguration.Builder(Uri.parse(sUrl))
                        .setMimeType(MimeTypes.TEXT_VTT)
                        .setLanguage(lang)
                        .setLabel(sName)
                        .build());
                }
                if (!subs.isEmpty()) {
                    hasSubtitlesAttached = true;
                    itemBuilder.setSubtitleConfigurations(subs);
                }
            } catch (Exception ignored) {}
        }

        player.setMediaItem(itemBuilder.build());
        if (!liveStream && startSeconds > 3.0) {
            player.seekTo(Math.round(startSeconds * 1000.0));
        }

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (sessionToken != activeSessionId) return;
                if (playbackState == Player.STATE_BUFFERING) {
                    loadingSpinner.setVisibility(View.VISIBLE);
                } else if (playbackState == Player.STATE_READY) {
                    loadingSpinner.setVisibility(View.GONE);
                    if (!appliedInitialTracks) {
                        appliedInitialTracks = true;
                        applyPreferredAudioTrack();
                        applyPreferredVideoQuality();
                    }
                } else if (playbackState == Player.STATE_ENDED) {
                    loadingSpinner.setVisibility(View.GONE);
                }
            }

            @Override
            public void onTracksChanged(Tracks tracks) {
                if (sessionToken != activeSessionId) return;
                updateAudioButtonVisibility(tracks);
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                if (sessionToken != activeSessionId) return;
                loadingSpinner.setVisibility(View.GONE);

                // If external subtitles caused a load error on a projector/CDN, retry cleanly without subtitles!
                if (hasSubtitlesAttached && !retriedWithoutSubtitles) {
                    retriedWithoutSubtitles = true;
                    double resumePos = player != null ? Math.max(currentStartSec, player.getCurrentPosition() / 1000.0) : currentStartSec;
                    releasePlayerOnly();
                    startExoPlayerInstance(currentUrl, resumePos, currentReferer, "", isLive, sessionToken);
                    return;
                }

                String msg = error.getMessage() != null ? error.getMessage() : "ExoPlayer error";
                closeWithError(msg);
            }
        });

        player.prepare();
        player.play();
        playerView.hideController();
        rootContainer.requestFocus();
        String qTag = "auto".equals(preferredQuality) ? "AUTO" : preferredQuality;
        showOsd("⚡ Нативний ExoPlayer • " + (liveStream ? "LIVE" : qTag));

        mainHandler.removeCallbacks(progressTicker);
        mainHandler.postDelayed(progressTicker, 2000);
    }

    private void applyQualityConstraintToBuilder(DefaultTrackSelector.Parameters.Builder builder, String quality) {
        if ("4K".equals(quality)) {
            builder.setMaxVideoSize(3840, 2160);
        } else if ("1080p".equals(quality)) {
            builder.setMaxVideoSize(1920, 1080);
        } else if ("720p".equals(quality)) {
            builder.setMaxVideoSize(1280, 720);
        } else if ("480p".equals(quality)) {
            builder.setMaxVideoSize(854, 480);
        } else {
            builder.clearVideoSizeConstraints();
        }
    }

    private void updateAudioButtonVisibility(Tracks tracks) {
        int audioCount = 0;
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() == C.TRACK_TYPE_AUDIO && g.isSupported()) {
                audioCount += g.length;
            }
        }
        audioBtn.setVisibility(audioCount > 1 || !audioLabels.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private static boolean langMatches(String fmtLang, String targetLang) {
        if (TextUtils.isEmpty(fmtLang) || TextUtils.isEmpty(targetLang)) return false;
        String l = fmtLang.trim().toLowerCase(Locale.US);
        String t = targetLang.trim().toLowerCase(Locale.US);
        if ("uk".equals(t)) return "uk".equals(l) || "ukr".equals(l) || "ua".equals(l);
        if ("en".equals(t)) return "en".equals(l) || "eng".equals(l);
        if ("pl".equals(t)) return "pl".equals(l) || "pol".equals(l);
        if ("es".equals(t)) return "es".equals(l) || "spa".equals(l);
        if ("ru".equals(t)) return "ru".equals(l) || "rus".equals(l);
        return l.equals(t);
    }

    private static int extractTrailingIndex(String raw) {
        if (TextUtils.isEmpty(raw)) return -1;
        int end = raw.length() - 1;
        while (end >= 0 && Character.isDigit(raw.charAt(end))) {
            end--;
        }
        if (end < raw.length() - 1) {
            try {
                return Integer.parseInt(raw.substring(end + 1));
            } catch (Exception ignored) {}
        }
        return -1;
    }

    private String flagForLang(String lang) {
        if ("en".equals(lang)) return "🇬🇧";
        if ("pl".equals(lang)) return "🇵🇱";
        if ("es".equals(lang)) return "🇪🇸";
        if ("ru".equals(lang)) return "🌐";
        return "🇺🇦";
    }

    private void applyPreferredAudioTrack() {
        if (player == null || trackSelector == null) return;
        Tracks tracks = player.getCurrentTracks();
        List<TrackSelectionEntry> entries = collectTrackEntries(tracks, C.TRACK_TYPE_AUDIO);
        if (entries.isEmpty()) return;

        TrackSelectionEntry target = null;
        String targetLang = preferredAudioLang;

        if (preferredAudioIndex >= 0) {
            for (TrackSelectionEntry entry : entries) {
                int labelIdx = extractTrailingIndex(entry.formatLabel);
                if (labelIdx == preferredAudioIndex) {
                    if (TextUtils.isEmpty(entry.language) || langMatches(entry.language, targetLang) || "pl".equals(targetLang) || "es".equals(targetLang)) {
                        target = entry;
                        break;
                    }
                }
            }
            if (target == null && preferredAudioIndex < entries.size()) {
                TrackSelectionEntry cand = entries.get(preferredAudioIndex);
                if (TextUtils.isEmpty(cand.language) || langMatches(cand.language, targetLang)) {
                    target = cand;
                }
            }
        }

        if (target == null) {
            for (TrackSelectionEntry entry : entries) {
                if (langMatches(entry.language, targetLang)) {
                    target = entry;
                    break;
                }
            }
        }

        if (target == null && ("pl".equals(targetLang) || "es".equals(targetLang))) {
            for (TrackSelectionEntry entry : entries) {
                if (langMatches(entry.language, "en")) {
                    target = entry;
                    break;
                }
            }
        }

        if (target != null) {
            selectTrackEntry(C.TRACK_TYPE_AUDIO, target);
            showOsd(flagForLang(targetLang) + " Озвучка: " + target.label);
        }
    }

    private static class VideoQualityEntry {
        final TrackGroup group;
        final int trackIndex;
        final int height;
        final int width;
        final int bitrate;
        final boolean selected;

        VideoQualityEntry(TrackGroup group, int trackIndex, int width, int height, int bitrate, boolean selected) {
            this.group = group;
            this.trackIndex = trackIndex;
            this.width = width;
            this.height = height;
            this.bitrate = bitrate;
            this.selected = selected;
        }

        String qualityCode() {
            if (height >= 2000) return "4K";
            if (height >= 1000) return "1080p";
            if (height >= 700) return "720p";
            return "480p";
        }

        String displayLabel() {
            String badge = height >= 2000 ? "💎 " + height + "p (4K UHD)"
                : height >= 1000 ? "📺 " + height + "p (Full HD)"
                : height >= 700 ? "⚡ " + height + "p (HD)"
                : "📱 " + height + "p (SD)";
            if (bitrate > 0) {
                double mbps = bitrate / 1_000_000.0;
                return String.format(Locale.US, "%s • %.1f Мбіт/с", badge, mbps);
            }
            return badge;
        }
    }

    private List<VideoQualityEntry> collectVideoQualities(Tracks tracks) {
        Map<Integer, VideoQualityEntry> byHeight = new LinkedHashMap<>();
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != C.TRACK_TYPE_VIDEO) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSupported(i)) continue;
                Format fmt = g.getTrackFormat(i);
                int h = fmt.height > 0 ? fmt.height : 0;
                if (h <= 0) continue;
                boolean sel = g.isTrackSelected(i);
                VideoQualityEntry prev = byHeight.get(h);
                if (prev == null || sel || fmt.bitrate > prev.bitrate) {
                    byHeight.put(h, new VideoQualityEntry(g.getMediaTrackGroup(), i, fmt.width, h, fmt.bitrate, sel));
                }
            }
        }
        List<VideoQualityEntry> list = new ArrayList<>(byHeight.values());
        Collections.sort(list, (a, b) -> Integer.compare(b.height, a.height));
        return list;
    }

    private void applyPreferredVideoQuality() {
        if (player == null || trackSelector == null) return;
        DefaultTrackSelector.Parameters.Builder builder = trackSelector.buildUponParameters();
        builder.clearOverridesOfType(C.TRACK_TYPE_VIDEO);
        applyQualityConstraintToBuilder(builder, preferredQuality);

        if (!"auto".equals(preferredQuality)) {
            List<VideoQualityEntry> list = collectVideoQualities(player.getCurrentTracks());
            if (!list.isEmpty()) {
                int targetH = "4K".equals(preferredQuality) ? 2160
                    : "1080p".equals(preferredQuality) ? 1080
                    : "720p".equals(preferredQuality) ? 720 : 480;
                VideoQualityEntry best = null;
                int bestDiff = Integer.MAX_VALUE;
                for (VideoQualityEntry entry : list) {
                    int diff = Math.abs(entry.height - targetH);
                    if (entry.height <= targetH + 40 && diff < bestDiff) {
                        bestDiff = diff;
                        best = entry;
                    }
                }
                if (best == null) {
                    best = list.get(list.size() - 1);
                }
                builder.addOverride(new TrackSelectionOverride(best.group, best.trackIndex));
            }
        }

        trackSelector.setParameters(builder);
        updateQualityButtonLabel();
    }

    private void showQualityDialog() {
        if (player == null || trackSelector == null) return;
        List<VideoQualityEntry> entries = collectVideoQualities(player.getCurrentTracks());

        List<String> labels = new ArrayList<>();
        final List<VideoQualityEntry> mappedEntries = new ArrayList<>();

        labels.add("⚡ Авто (Макс. якість під мережу)");
        mappedEntries.add(null);

        int checked = "auto".equals(preferredQuality) ? 0 : -1;

        if (!entries.isEmpty()) {
            for (int i = 0; i < entries.size(); i++) {
                VideoQualityEntry e = entries.get(i);
                labels.add(e.displayLabel());
                mappedEntries.add(e);
                if (!"auto".equals(preferredQuality) && e.selected && checked < 0) {
                    checked = i + 1;
                }
            }
        } else {
            // Single-stream or pre-ready fallback presets
            String[] presets = new String[] { "1080p", "720p", "480p" };
            String[] presetLabels = new String[] {
                "📺 1080p Full HD",
                "⚡ 720p HD Ready",
                "📱 480p SD Економ"
            };
            for (int i = 0; i < presets.length; i++) {
                labels.add(presetLabels[i]);
                mappedEntries.add(null);
                if (presets[i].equals(preferredQuality)) {
                    checked = i + 1;
                }
            }
        }

        if (checked < 0) checked = 0;

        new AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("🎬 Вибір якості відео")
            .setSingleChoiceItems(labels.toArray(new String[0]), checked, (dialog, which) -> {
                DefaultTrackSelector.Parameters.Builder builder = trackSelector.buildUponParameters();
                builder.clearOverridesOfType(C.TRACK_TYPE_VIDEO);

                if (which == 0) {
                    preferredQuality = "auto";
                    builder.clearVideoSizeConstraints();
                    trackSelector.setParameters(builder);
                    updateQualityButtonLabel();
                    listener.onQualitySelected("auto");
                    showOsd("🎬 Якість: Авто (Найкраща)");
                } else if (!entries.isEmpty() && which - 1 < entries.size()) {
                    VideoQualityEntry picked = entries.get(which - 1);
                    preferredQuality = picked.qualityCode();
                    builder.clearVideoSizeConstraints();
                    builder.addOverride(new TrackSelectionOverride(picked.group, picked.trackIndex));
                    trackSelector.setParameters(builder);
                    updateQualityButtonLabel();
                    listener.onQualitySelected(preferredQuality);
                    showOsd("🎬 Якість: " + picked.height + "p");
                } else {
                    String[] presets = new String[] { "1080p", "720p", "480p" };
                    int idx = Math.max(0, Math.min(presets.length - 1, which - 1));
                    preferredQuality = presets[idx];
                    applyQualityConstraintToBuilder(builder, preferredQuality);
                    trackSelector.setParameters(builder);
                    updateQualityButtonLabel();
                    listener.onQualitySelected(preferredQuality);
                    showOsd("🎬 Якість: " + preferredQuality);
                }
                dialog.dismiss();
            })
            .setNegativeButton("Скасувати", null)
            .show();
    }

    private void showServerDialog() {
        if (serverEntries.isEmpty()) {
            showOsd("Доступний лише 1 сервер");
            return;
        }
        String[] labels = new String[serverEntries.size()];
        int checked = 0;
        for (int i = 0; i < serverEntries.size(); i++) {
            ServerEntry s = serverEntries.get(i);
            labels[i] = s.badge.isEmpty() ? s.name : (s.name + " [" + s.badge + "]");
            if (s.id.equals(activeServerId)) {
                checked = i;
            }
        }
        new AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("📡 Вибір джерела / сервера")
            .setSingleChoiceItems(labels, checked, (dialog, which) -> {
                ServerEntry picked = serverEntries.get(which);
                dialog.dismiss();
                if (!picked.id.equals(activeServerId)) {
                    activeServerId = picked.id;
                    showOsd("📡 Перемикання на " + picked.name + "...");
                    listener.onServerSelected(picked.id);
                }
            })
            .setNegativeButton("Скасувати", null)
            .show();
    }

    private static class TrackSelectionEntry {
        final TrackGroup group;
        final int trackIndex;
        final String label;
        final String language;
        final String formatLabel;
        final boolean selected;

        TrackSelectionEntry(TrackGroup group, int trackIndex, String label, String language, String formatLabel, boolean selected) {
            this.group = group;
            this.trackIndex = trackIndex;
            this.label = label;
            this.language = language;
            this.formatLabel = formatLabel;
            this.selected = selected;
        }
    }

    private List<TrackSelectionEntry> collectTrackEntries(Tracks tracks, int trackType) {
        List<TrackSelectionEntry> list = new ArrayList<>();
        int idx = 0;
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != trackType) continue;
            for (int i = 0; i < g.length; i++) {
                if (!g.isTrackSupported(i)) continue;
                Format fmt = g.getTrackFormat(i);
                String rawFmtLabel = !TextUtils.isEmpty(fmt.label) ? fmt.label : (fmt.id != null ? fmt.id : "");
                int mappedIdx = trackType == C.TRACK_TYPE_AUDIO ? extractTrailingIndex(rawFmtLabel) : -1;
                String label;
                if (trackType == C.TRACK_TYPE_AUDIO && mappedIdx >= 0 && mappedIdx < audioLabels.size()) {
                    label = audioLabels.get(mappedIdx);
                } else if (trackType == C.TRACK_TYPE_AUDIO && idx < audioLabels.size()) {
                    label = audioLabels.get(idx);
                } else if (!TextUtils.isEmpty(fmt.label)) {
                    label = fmt.label;
                } else if (!TextUtils.isEmpty(fmt.language)) {
                    label = fmt.language.toUpperCase(Locale.US);
                } else {
                    label = (trackType == C.TRACK_TYPE_AUDIO ? "Аудіо " : "Субтитри ") + (idx + 1);
                }
                list.add(new TrackSelectionEntry(g.getMediaTrackGroup(), i, label, fmt.language, rawFmtLabel, g.isTrackSelected(i)));
                idx++;
            }
        }
        return list;
    }

    private void selectTrackEntry(int trackType, TrackSelectionEntry entry) {
        if (trackSelector == null) return;
        DefaultTrackSelector.Parameters.Builder builder = trackSelector.buildUponParameters();
        builder.setTrackTypeDisabled(trackType, false);
        builder.clearOverridesOfType(trackType);
        builder.addOverride(new TrackSelectionOverride(entry.group, entry.trackIndex));
        trackSelector.setParameters(builder);
    }

    private void showAudioDialog() {
        if (player == null) return;
        List<TrackSelectionEntry> entries = collectTrackEntries(player.getCurrentTracks(), C.TRACK_TYPE_AUDIO);
        if (entries.isEmpty()) {
            showOsd("Доступна лише 1 аудіодоріжка");
            return;
        }
        String[] labels = new String[entries.size()];
        int checked = 0;
        for (int i = 0; i < entries.size(); i++) {
            labels[i] = entries.get(i).label;
            if (entries.get(i).selected) checked = i;
        }
        new AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("🎙 Вибір озвучення")
            .setSingleChoiceItems(labels, checked, (dialog, which) -> {
                selectTrackEntry(C.TRACK_TYPE_AUDIO, entries.get(which));
                showOsd("🎙 " + entries.get(which).label);
                dialog.dismiss();
            })
            .setNegativeButton("Скасувати", null)
            .show();
    }

    private void showSubtitleDialog() {
        if (player == null) return;
        List<TrackSelectionEntry> entries = collectTrackEntries(player.getCurrentTracks(), C.TRACK_TYPE_TEXT);
        String[] labels = new String[entries.size() + 1];
        labels[0] = "Вимкнено";
        int checked = 0;
        for (int i = 0; i < entries.size(); i++) {
            labels[i + 1] = entries.get(i).label;
            if (entries.get(i).selected) checked = i + 1;
        }
        new AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("💬 Субтитри")
            .setSingleChoiceItems(labels, checked, (dialog, which) -> {
                if (which == 0) {
                    if (trackSelector != null) {
                        trackSelector.setParameters(
                            trackSelector.buildUponParameters().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                        );
                    }
                    showOsd("💬 Субтитри вимкнено");
                } else {
                    selectTrackEntry(C.TRACK_TYPE_TEXT, entries.get(which - 1));
                    showOsd("💬 " + entries.get(which - 1).label);
                }
                dialog.dismiss();
            })
            .setNegativeButton("Скасувати", null)
            .show();
    }

    private void cycleAspectMode() {
        if (currentResizeMode == AspectRatioFrameLayout.RESIZE_MODE_FIT) {
            currentResizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM;
            showOsd("🖵 Екран: Заповнити (Zoom)");
        } else if (currentResizeMode == AspectRatioFrameLayout.RESIZE_MODE_ZOOM) {
            currentResizeMode = AspectRatioFrameLayout.RESIZE_MODE_FILL;
            showOsd("🖵 Екран: Розтягнути (16:9)");
        } else {
            currentResizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT;
            showOsd("🖵 Екран: Оригінал (Fit)");
        }
        playerView.setResizeMode(currentResizeMode);
    }

    private void showOsd(String msg) {
        mainHandler.removeCallbacks(hideOsdTask);
        osdView.setText(msg);
        osdView.setVisibility(View.VISIBLE);
        mainHandler.postDelayed(hideOsdTask, 1800);
    }

    public boolean handleKeyEvent(KeyEvent event) {
        if (!isShowing || event == null) return false;
        int keyCode = event.getKeyCode();
        int action = event.getAction();

        if (keyCode == KeyEvent.KEYCODE_BACK || keyCode == KeyEvent.KEYCODE_ESCAPE) {
            // Guard against stray key-up events immediately after player launch (< 450ms)
            if (SystemClock.uptimeMillis() - shownAtUptimeMs < 450) {
                return true;
            }
            if (action == KeyEvent.ACTION_DOWN) {
                sawBackDown = true;
                return true;
            }
            if (action == KeyEvent.ACTION_UP && sawBackDown) {
                sawBackDown = false;
                close(false);
            }
            return true;
        }

        if (action == KeyEvent.ACTION_DOWN) {
            boolean controllerVisible = playerView.isControllerFullyVisible();

            if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE ||
                keyCode == KeyEvent.KEYCODE_MEDIA_PLAY ||
                keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) {
                if (player != null) {
                    if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY) player.play();
                    else if (keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) player.pause();
                    else if (player.isPlaying()) player.pause();
                    else player.play();
                    showOsd(player.isPlaying() ? "▶ Відтворення" : "⏸ Пауза");
                    playerView.showController();
                }
                return true;
            }

            if ((keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER) && !controllerVisible) {
                if (player != null) {
                    if (player.isPlaying()) {
                        player.pause();
                        showOsd("⏸ Пауза");
                    } else {
                        player.play();
                        showOsd("▶ Відтворення");
                    }
                    playerView.showController();
                }
                return true;
            }

            if ((keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_MEDIA_REWIND) && !controllerVisible) {
                if (player != null && !isLive) {
                    long target = Math.max(0, player.getCurrentPosition() - 10_000);
                    player.seekTo(target);
                    showOsd("⏪ -10с");
                } else {
                    playerView.showController();
                }
                return true;
            }

            if ((keyCode == KeyEvent.KEYCODE_DPAD_RIGHT || keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) && !controllerVisible) {
                if (player != null && !isLive) {
                    long dur = player.getDuration();
                    long target = dur > 0 ? Math.min(dur, player.getCurrentPosition() + 10_000) : player.getCurrentPosition() + 10_000;
                    player.seekTo(target);
                    showOsd("⏩ +10с");
                } else {
                    playerView.showController();
                }
                return true;
            }

            if ((keyCode == KeyEvent.KEYCODE_DPAD_UP || keyCode == KeyEvent.KEYCODE_DPAD_DOWN) && !controllerVisible) {
                playerView.showController();
                if (keyCode == KeyEvent.KEYCODE_DPAD_UP) {
                    qualityBtn.requestFocus();
                }
                return true;
            }

            if (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_SETTINGS) {
                showQualityDialog();
                return true;
            }
        }

        // Consume all D-Pad / Center / Media events while overlay is active so nothing leaks to hidden WebView
        rootContainer.dispatchKeyEvent(event);
        return true;
    }

    public void close(boolean fallbackToWeb) {
        synchronized (this) {
            activeSessionId++;
        }
        mainHandler.post(() -> {
            if (!isShowing) return;
            double curSec = player != null ? Math.max(0.0, player.getCurrentPosition() / 1000.0) : 0.0;
            double durSec = (player != null && player.getDuration() > 0) ? player.getDuration() / 1000.0 : 0.0;
            releasePlayerOnly();
            isShowing = false;
            rootContainer.setVisibility(View.GONE);
            listener.onClosed(curSec, durSec, fallbackToWeb);
        });
    }

    /**
     * Programmatic silent hide used when React unmounts or switches streams.
     * Releases ExoPlayer without firing onClosed back to JS (prevents race-condition auto-close!).
     */
    public void hideSilently() {
        synchronized (this) {
            activeSessionId++;
        }
        mainHandler.post(() -> {
            if (!isShowing && player == null) return;
            releasePlayerOnly();
            isShowing = false;
            rootContainer.setVisibility(View.GONE);
            listener.onSilentHide();
        });
    }

    private void closeWithError(String reason) {
        synchronized (this) {
            activeSessionId++;
        }
        mainHandler.post(() -> {
            if (!isShowing) return;
            releasePlayerOnly();
            isShowing = false;
            rootContainer.setVisibility(View.GONE);
            listener.onError(reason);
        });
    }

    public void releasePlayerOnly() {
        mainHandler.removeCallbacks(progressTicker);
        mainHandler.removeCallbacks(hideOsdTask);
        if (player != null) {
            try {
                player.stop();
                player.release();
            } catch (Exception ignored) {}
            player = null;
        }
        playerView.setPlayer(null);
    }

    public void onPause() {
        if (player != null && player.isPlaying()) {
            player.pause();
        }
    }
}
