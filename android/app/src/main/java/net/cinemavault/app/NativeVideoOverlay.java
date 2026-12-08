package net.cinemavault.app;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.ClipDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import okhttp3.ConnectionPool;
import okhttp3.OkHttpClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.concurrent.TimeUnit;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Hardware-accelerated native Media3 ExoPlayer overlay for Smart TVs, Projectors, Tablets & Phones.
 * Features custom Canvas vector icons (zero broken Unicode glyphs), deterministic D-Pad HUD navigation,
 * custom dark cinema TV dialogs, touch double-tap seek gestures, and instant return to Movie Menu.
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

    private enum VectorIcon {
        BACK,
        MENU,
        QUALITY,
        AUDIO,
        SUBTITLES,
        SERVER,
        SCREEN,
        WEB,
        PLAY,
        PAUSE,
        REWIND,
        FORWARD
    }

    private final Activity activity;
    private final FrameLayout rootContainer;
    private final PlayerView playerView;
    private final View touchSurface;
    private final LinearLayout topBar;
    private final LinearLayout bottomBar;
    private final HorizontalScrollView topActionScroll;
    private final HorizontalScrollView bottomActionScroll;
    private final TextView titleView;
    private final TextView subtitleView;
    private final TextView timeCurrentView;
    private final TextView timeDurationView;
    private final SeekBar seekBar;
    private final TextView osdView;
    private final ProgressBar loadingSpinner;

    private final Button backBtn;
    private final Button movieMenuBtn;
    private final Button qualityBtn;
    private final Button audioBtn;
    private final Button subBtn;
    private final Button serverBtn;
    private final Button aspectBtn;
    private final Button webFallbackBtn;

    private final Button playPauseBtn;
    private final Button rewindBtn;
    private final Button forwardBtn;
    private final Button bottomMenuBtn;
    private final Button bottomAudioBtn;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Listener listener;

    private static volatile OkHttpClient sharedOkHttpClient;

    private static OkHttpClient getSharedOkHttpClient() {
        if (sharedOkHttpClient == null) {
            synchronized (NativeVideoOverlay.class) {
                if (sharedOkHttpClient == null) {
                    sharedOkHttpClient = new OkHttpClient.Builder()
                        .connectTimeout(8, TimeUnit.SECONDS)
                        .readTimeout(12, TimeUnit.SECONDS)
                        .connectionPool(new ConnectionPool(8, 5, TimeUnit.MINUTES))
                        .retryOnConnectionFailure(true)
                        .followRedirects(true)
                        .followSslRedirects(true)
                        .build();
                }
            }
        }
        return sharedOkHttpClient;
    }

    private ExoPlayer player;
    private DefaultTrackSelector trackSelector;
    private Dialog activeDialog = null;
    private volatile boolean isShowing = false;
    private boolean isHudVisible = false;
    private boolean isTvMode = false;
    private boolean isLive = false;
    private boolean isSeekingFromTouch = false;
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

    private final Runnable hideHudTask = this::hideControllerHud;

    private final Runnable progressTicker = new Runnable() {
        @Override
        public void run() {
            if (!isShowing || player == null) return;
            long posMs = Math.max(0L, player.getCurrentPosition());
            long durMs = Math.max(0L, player.getDuration());
            double curSec = posMs / 1000.0;
            double durSec = durMs > 0 ? durMs / 1000.0 : 0.0;

            updateTimeAndSeekUi(posMs, durMs, player.getBufferedPosition());
            listener.onProgress(curSec, durSec, player.isPlaying());
            mainHandler.postDelayed(this, 1000);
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

        // Pure SurfaceView PlayerView (custom CinemaVault HUD handles all touch & D-Pad controls cleanly)
        playerView = new PlayerView(activity);
        playerView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        playerView.setBackgroundColor(Color.BLACK);
        playerView.setUseController(false);
        playerView.setKeepScreenOn(true);
        rootContainer.addView(playerView);

        // Transparent Touch Gesture Overlay (single-tap HUD toggle, YouTube-style left/right/center double-tap)
        touchSurface = new View(activity);
        touchSurface.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        touchSurface.setClickable(true);
        touchSurface.setFocusable(false);
        GestureDetector gestureDetector = new GestureDetector(activity, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onSingleTapConfirmed(MotionEvent e) {
                if (!isShowing) return false;
                if (isHudVisible) {
                    hideControllerHud();
                } else {
                    showControllerHud(true);
                }
                return true;
            }

            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (!isShowing || player == null) return false;
                int w = Math.max(1, touchSurface.getWidth());
                float normX = e.getX() / (float) w;
                if (normX < 0.33f && !isLive) {
                    seekByMs(-10_000L);
                    showOsd("<< -10 сек");
                } else if (normX > 0.67f && !isLive) {
                    seekByMs(10_000L);
                    showOsd(">> +10 сек");
                } else {
                    togglePlayPause();
                }
                return true;
            }
        });
        touchSurface.setOnTouchListener((v, event) -> {
            gestureDetector.onTouchEvent(event);
            return true;
        });
        rootContainer.addView(touchSurface);

        // ──────── TOP HUD BAR ────────
        topBar = new LinearLayout(activity);
        topBar.setOrientation(LinearLayout.VERTICAL);
        topBar.setPadding(dp(16), dp(12), dp(16), dp(18));
        topBar.setClickable(true);
        GradientDrawable topGrad = new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[] { Color.parseColor("#F007090E"), Color.parseColor("#AA07090E"), Color.TRANSPARENT }
        );
        topBar.setBackground(topGrad);

        LinearLayout headerRow = new LinearLayout(activity);
        headerRow.setOrientation(LinearLayout.HORIZONTAL);
        headerRow.setGravity(Gravity.CENTER_VERTICAL);

        backBtn = createHudButton("Назад", VectorIcon.BACK, Color.parseColor("#33FFFFFF"));
        LinearLayout.LayoutParams backLp = (LinearLayout.LayoutParams) backBtn.getLayoutParams();
        backLp.setMarginStart(0);
        backBtn.setLayoutParams(backLp);
        backBtn.setOnClickListener(v -> close(false));

        movieMenuBtn = createHudButton("Меню фільму", VectorIcon.MENU, Color.parseColor("#CCDC2626"));
        movieMenuBtn.setOnClickListener(v -> close(false));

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
        subtitleView.setTextColor(Color.parseColor("#CBD5E1"));
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        subtitleView.setSingleLine(true);
        subtitleView.setEllipsize(TextUtils.TruncateAt.END);

        titleBox.addView(titleView);
        titleBox.addView(subtitleView);

        headerRow.addView(backBtn);
        headerRow.addView(titleBox);
        headerRow.addView(movieMenuBtn);
        topBar.addView(headerRow);

        topActionScroll = new HorizontalScrollView(activity);
        topActionScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout.LayoutParams scrollLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        scrollLp.topMargin = dp(10);
        topActionScroll.setLayoutParams(scrollLp);

        LinearLayout actionRow = new LinearLayout(activity);
        actionRow.setOrientation(LinearLayout.HORIZONTAL);
        actionRow.setGravity(Gravity.CENTER_VERTICAL);

        qualityBtn = createHudButton("Якість: Авто", VectorIcon.QUALITY, Color.parseColor("#CC059669"));
        LinearLayout.LayoutParams qLp = (LinearLayout.LayoutParams) qualityBtn.getLayoutParams();
        qLp.setMarginStart(0);
        qualityBtn.setLayoutParams(qLp);
        qualityBtn.setOnClickListener(v -> showQualityDialog());

        audioBtn = createHudButton("Озвучка", VectorIcon.AUDIO, Color.parseColor("#CC1D4ED8"));
        audioBtn.setOnClickListener(v -> showAudioDialog());

        subBtn = createHudButton("Субтитри", VectorIcon.SUBTITLES, Color.parseColor("#44FFFFFF"));
        subBtn.setOnClickListener(v -> showSubtitleDialog());

        serverBtn = createHudButton("Сервер", VectorIcon.SERVER, Color.parseColor("#B37C3AED"));
        serverBtn.setOnClickListener(v -> showServerDialog());

        aspectBtn = createHudButton("Екран", VectorIcon.SCREEN, Color.parseColor("#44FFFFFF"));
        aspectBtn.setOnClickListener(v -> cycleAspectMode());

        webFallbackBtn = createHudButton("Веб-плеєр", VectorIcon.WEB, Color.parseColor("#44FFFFFF"));
        webFallbackBtn.setOnClickListener(v -> close(true));

        actionRow.addView(qualityBtn);
        actionRow.addView(audioBtn);
        actionRow.addView(subBtn);
        actionRow.addView(serverBtn);
        actionRow.addView(aspectBtn);
        actionRow.addView(webFallbackBtn);
        topActionScroll.addView(actionRow);
        topBar.addView(topActionScroll);

        rootContainer.addView(topBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP
        ));

        // ──────── BOTTOM TRANSPORT & SEEKBAR DOCK ────────
        bottomBar = new LinearLayout(activity);
        bottomBar.setOrientation(LinearLayout.VERTICAL);
        bottomBar.setPadding(dp(16), dp(20), dp(16), dp(14));
        bottomBar.setClickable(true);
        GradientDrawable botGrad = new GradientDrawable(
            GradientDrawable.Orientation.BOTTOM_TOP,
            new int[] { Color.parseColor("#F507090E"), Color.parseColor("#B807090E"), Color.TRANSPARENT }
        );
        bottomBar.setBackground(botGrad);

        LinearLayout seekRow = new LinearLayout(activity);
        seekRow.setOrientation(LinearLayout.HORIZONTAL);
        seekRow.setGravity(Gravity.CENTER_VERTICAL);

        timeCurrentView = new TextView(activity);
        timeCurrentView.setText("00:00");
        timeCurrentView.setTextColor(Color.parseColor("#FBBF24"));
        timeCurrentView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        timeCurrentView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);

        timeDurationView = new TextView(activity);
        timeDurationView.setText("00:00");
        timeDurationView.setTextColor(Color.parseColor("#CBD5E1"));
        timeDurationView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        timeDurationView.setTypeface(Typeface.MONOSPACE);

        seekBar = new SeekBar(activity);
        seekBar.setId(View.generateViewId());
        seekBar.setMax(1000);
        seekBar.setFocusable(true);
        seekBar.setFocusableInTouchMode(false);
        seekBar.setPadding(dp(8), dp(6), dp(8), dp(6));
        configureSeekBarDrawables(seekBar);
        LinearLayout.LayoutParams sbLp = new LinearLayout.LayoutParams(
            0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f
        );
        sbLp.setMargins(dp(8), 0, dp(8), 0);
        seekBar.setLayoutParams(sbLp);
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar bar, int progress, boolean fromUser) {
                if (fromUser && player != null && player.getDuration() > 0) {
                    long targetMs = (long) ((progress / 1000.0) * player.getDuration());
                    timeCurrentView.setText(formatTimeMs(targetMs));
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar bar) {
                isSeekingFromTouch = true;
                cancelAutoHideHud();
            }

            @Override
            public void onStopTrackingTouch(SeekBar bar) {
                isSeekingFromTouch = false;
                if (player != null && player.getDuration() > 0 && !isLive) {
                    long targetMs = (long) ((bar.getProgress() / 1000.0) * player.getDuration());
                    player.seekTo(targetMs);
                }
                scheduleAutoHideHud();
            }
        });

        seekRow.addView(timeCurrentView);
        seekRow.addView(seekBar);
        seekRow.addView(timeDurationView);
        bottomBar.addView(seekRow);

        bottomActionScroll = new HorizontalScrollView(activity);
        bottomActionScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout.LayoutParams botScrollLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        botScrollLp.topMargin = dp(8);
        bottomActionScroll.setLayoutParams(botScrollLp);

        LinearLayout botControls = new LinearLayout(activity);
        botControls.setOrientation(LinearLayout.HORIZONTAL);
        botControls.setGravity(Gravity.CENTER_VERTICAL);

        playPauseBtn = createHudButton("Пауза", VectorIcon.PAUSE, Color.parseColor("#E6DC2626"));
        LinearLayout.LayoutParams ppLp = (LinearLayout.LayoutParams) playPauseBtn.getLayoutParams();
        ppLp.setMarginStart(0);
        playPauseBtn.setLayoutParams(ppLp);
        playPauseBtn.setOnClickListener(v -> togglePlayPause());

        rewindBtn = createHudButton("-10с", VectorIcon.REWIND, Color.parseColor("#33FFFFFF"));
        rewindBtn.setOnClickListener(v -> {
            if (!isLive) {
                seekByMs(-10_000L);
                showOsd("<< -10с");
            }
            scheduleAutoHideHud();
        });

        forwardBtn = createHudButton("+10с", VectorIcon.FORWARD, Color.parseColor("#33FFFFFF"));
        forwardBtn.setOnClickListener(v -> {
            if (!isLive) {
                seekByMs(10_000L);
                showOsd(">> +10с");
            }
            scheduleAutoHideHud();
        });

        bottomAudioBtn = createHudButton("Мова / Озвучка", VectorIcon.AUDIO, Color.parseColor("#CC1D4ED8"));
        bottomAudioBtn.setOnClickListener(v -> showAudioDialog());

        bottomMenuBtn = createHudButton("Меню і Налаштування", VectorIcon.MENU, Color.parseColor("#44FFFFFF"));
        bottomMenuBtn.setOnClickListener(v -> showQuickMenuDialog());

        botControls.addView(playPauseBtn);
        botControls.addView(rewindBtn);
        botControls.addView(forwardBtn);
        botControls.addView(bottomAudioBtn);
        botControls.addView(bottomMenuBtn);
        bottomActionScroll.addView(botControls);
        bottomBar.addView(bottomActionScroll);

        rootContainer.addView(bottomBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM
        ));

        wireDeterministicFocusNavigation();

        // Center OSD feedback pill
        osdView = new TextView(activity);
        osdView.setTextColor(Color.WHITE);
        osdView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        osdView.setTypeface(Typeface.DEFAULT_BOLD);
        osdView.setPadding(dp(18), dp(10), dp(18), dp(10));
        GradientDrawable osdBg = new GradientDrawable();
        osdBg.setColor(Color.parseColor("#E60B101D"));
        osdBg.setCornerRadius(dp(24));
        osdBg.setStroke(dp(1), Color.parseColor("#55FFFFFF"));
        osdView.setBackground(osdBg);
        osdView.setVisibility(View.GONE);
        FrameLayout.LayoutParams osdParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER_HORIZONTAL | Gravity.TOP
        );
        osdParams.topMargin = dp(110);
        rootContainer.addView(osdView, osdParams);

        // Initial buffering spinner
        loadingSpinner = new ProgressBar(activity);
        loadingSpinner.setIndeterminate(true);
        FrameLayout.LayoutParams spinParams = new FrameLayout.LayoutParams(
            dp(54), dp(54), Gravity.CENTER
        );
        rootContainer.addView(loadingSpinner, spinParams);

        setHudVisibleState(false);
    }

    private void wireDeterministicFocusNavigation() {
        // Explicit Up/Down links so D-Pad NEVER gets trapped or jumps erratically
        backBtn.setNextFocusDownId(qualityBtn.getId());
        movieMenuBtn.setNextFocusDownId(qualityBtn.getId());
        backBtn.setNextFocusRightId(movieMenuBtn.getId());
        movieMenuBtn.setNextFocusLeftId(backBtn.getId());

        Button[] topActions = new Button[] {
            qualityBtn, audioBtn, subBtn, serverBtn, aspectBtn, webFallbackBtn
        };
        for (Button b : topActions) {
            b.setNextFocusUpId(backBtn.getId());
            b.setNextFocusDownId(seekBar.getId());
        }

        seekBar.setNextFocusUpId(qualityBtn.getId());
        seekBar.setNextFocusDownId(playPauseBtn.getId());

        Button[] botActions = new Button[] {
            playPauseBtn, rewindBtn, forwardBtn, bottomAudioBtn, bottomMenuBtn
        };
        for (Button b : botActions) {
            b.setNextFocusUpId(seekBar.getId());
        }
    }

    private void configureSeekBarDrawables(SeekBar bar) {
        GradientDrawable bgTrack = new GradientDrawable();
        bgTrack.setColor(Color.parseColor("#44FFFFFF"));
        bgTrack.setCornerRadius(dp(4));

        GradientDrawable secTrack = new GradientDrawable();
        secTrack.setColor(Color.parseColor("#80CBD5E1"));
        secTrack.setCornerRadius(dp(4));
        ClipDrawable secClip = new ClipDrawable(secTrack, Gravity.START, ClipDrawable.HORIZONTAL);

        GradientDrawable progTrack = new GradientDrawable();
        progTrack.setColor(Color.parseColor("#EF4444"));
        progTrack.setCornerRadius(dp(4));
        ClipDrawable progClip = new ClipDrawable(progTrack, Gravity.START, ClipDrawable.HORIZONTAL);

        LayerDrawable layers = new LayerDrawable(new Drawable[] { bgTrack, secClip, progClip });
        layers.setId(0, android.R.id.background);
        layers.setId(1, android.R.id.secondaryProgress);
        layers.setId(2, android.R.id.progress);
        bar.setProgressDrawable(layers);

        GradientDrawable thumbNormal = new GradientDrawable();
        thumbNormal.setShape(GradientDrawable.OVAL);
        thumbNormal.setSize(dp(14), dp(14));
        thumbNormal.setColor(Color.WHITE);
        thumbNormal.setStroke(dp(2), Color.parseColor("#EF4444"));

        GradientDrawable thumbFocused = new GradientDrawable();
        thumbFocused.setShape(GradientDrawable.OVAL);
        thumbFocused.setSize(dp(20), dp(20));
        thumbFocused.setColor(Color.parseColor("#EF4444"));
        thumbFocused.setStroke(dp(3), Color.WHITE);

        StateListDrawable thumbStates = new StateListDrawable();
        thumbStates.addState(new int[] { android.R.attr.state_focused }, thumbFocused);
        thumbStates.addState(new int[] { android.R.attr.state_pressed }, thumbFocused);
        thumbStates.addState(new int[] {}, thumbNormal);
        bar.setThumb(thumbStates);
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

    private Drawable createVectorIcon(VectorIcon type, int color, int sizeDp) {
        final int sizePx = dp(sizeDp);
        return new Drawable() {
            private final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);

            {
                strokePaint.setColor(color);
                strokePaint.setStyle(Paint.Style.STROKE);
                strokePaint.setStrokeWidth(Math.max(2f, sizePx * 0.11f));
                strokePaint.setStrokeCap(Paint.Cap.ROUND);
                strokePaint.setStrokeJoin(Paint.Join.ROUND);

                fillPaint.setColor(color);
                fillPaint.setStyle(Paint.Style.FILL);
            }

            @Override
            public int getIntrinsicWidth() {
                return sizePx;
            }

            @Override
            public int getIntrinsicHeight() {
                return sizePx;
            }

            @Override
            public void draw(@NonNull Canvas canvas) {
                float w = sizePx;
                float h = sizePx;
                float p = w * 0.14f;
                Path path = new Path();

                switch (type) {
                    case BACK:
                        path.moveTo(w * 0.62f, h * 0.22f);
                        path.lineTo(w * 0.28f, h * 0.50f);
                        path.lineTo(w * 0.62f, h * 0.78f);
                        path.moveTo(w * 0.30f, h * 0.50f);
                        path.lineTo(w * 0.82f, h * 0.50f);
                        canvas.drawPath(path, strokePaint);
                        break;

                    case MENU:
                        canvas.drawLine(p, h * 0.28f, w - p, h * 0.28f, strokePaint);
                        canvas.drawLine(p, h * 0.50f, w - p, h * 0.50f, strokePaint);
                        canvas.drawLine(p, h * 0.72f, w - p, h * 0.72f, strokePaint);
                        break;

                    case QUALITY:
                        // Sliders icon
                        canvas.drawLine(p, h * 0.30f, w - p, h * 0.30f, strokePaint);
                        canvas.drawLine(p, h * 0.70f, w - p, h * 0.70f, strokePaint);
                        canvas.drawCircle(w * 0.36f, h * 0.30f, w * 0.11f, fillPaint);
                        canvas.drawCircle(w * 0.66f, h * 0.70f, w * 0.11f, fillPaint);
                        break;

                    case AUDIO:
                        // Speaker + wave
                        path.moveTo(w * 0.16f, h * 0.38f);
                        path.lineTo(w * 0.34f, h * 0.38f);
                        path.lineTo(w * 0.56f, h * 0.20f);
                        path.lineTo(w * 0.56f, h * 0.80f);
                        path.lineTo(w * 0.34f, h * 0.62f);
                        path.lineTo(w * 0.16f, h * 0.62f);
                        path.close();
                        canvas.drawPath(path, fillPaint);
                        canvas.drawArc(new RectF(w * 0.52f, h * 0.28f, w * 0.80f, h * 0.72f), -50f, 100f, false, strokePaint);
                        break;

                    case SUBTITLES:
                        canvas.drawRoundRect(new RectF(p, h * 0.22f, w - p, h * 0.78f), w * 0.12f, w * 0.12f, strokePaint);
                        canvas.drawLine(w * 0.28f, h * 0.48f, w * 0.52f, h * 0.48f, strokePaint);
                        canvas.drawLine(w * 0.28f, h * 0.64f, w * 0.72f, h * 0.64f, strokePaint);
                        break;

                    case SERVER:
                        canvas.drawCircle(w * 0.50f, h * 0.58f, w * 0.10f, fillPaint);
                        canvas.drawArc(new RectF(w * 0.28f, h * 0.36f, w * 0.72f, h * 0.80f), -145f, 110f, false, strokePaint);
                        canvas.drawArc(new RectF(w * 0.14f, h * 0.20f, w * 0.86f, h * 0.92f), -145f, 110f, false, strokePaint);
                        break;

                    case SCREEN:
                        // Clean 16:9 widescreen frame with corner brackets (replaces U+1F5B5 glyph)
                        canvas.drawRoundRect(new RectF(p, h * 0.22f, w - p, h * 0.78f), w * 0.10f, w * 0.10f, strokePaint);
                        canvas.drawLine(w * 0.34f, h * 0.38f, w * 0.46f, h * 0.38f, strokePaint);
                        canvas.drawLine(w * 0.34f, h * 0.38f, w * 0.34f, h * 0.50f, strokePaint);
                        canvas.drawLine(w * 0.66f, h * 0.62f, w * 0.54f, h * 0.62f, strokePaint);
                        canvas.drawLine(w * 0.66f, h * 0.62f, w * 0.66f, h * 0.50f, strokePaint);
                        break;

                    case WEB:
                        canvas.drawCircle(w * 0.50f, h * 0.50f, w * 0.34f, strokePaint);
                        canvas.drawLine(w * 0.18f, h * 0.50f, w * 0.82f, h * 0.50f, strokePaint);
                        canvas.drawOval(new RectF(w * 0.34f, h * 0.16f, w * 0.66f, h * 0.84f), strokePaint);
                        break;

                    case PLAY:
                        path.moveTo(w * 0.28f, h * 0.20f);
                        path.lineTo(w * 0.80f, h * 0.50f);
                        path.lineTo(w * 0.28f, h * 0.80f);
                        path.close();
                        canvas.drawPath(path, fillPaint);
                        break;

                    case PAUSE:
                        canvas.drawRoundRect(new RectF(w * 0.26f, h * 0.22f, w * 0.42f, h * 0.78f), 3f, 3f, fillPaint);
                        canvas.drawRoundRect(new RectF(w * 0.58f, h * 0.22f, w * 0.74f, h * 0.78f), 3f, 3f, fillPaint);
                        break;

                    case REWIND:
                        path.moveTo(w * 0.48f, h * 0.24f);
                        path.lineTo(w * 0.20f, h * 0.50f);
                        path.lineTo(w * 0.48f, h * 0.76f);
                        path.moveTo(w * 0.80f, h * 0.24f);
                        path.lineTo(w * 0.52f, h * 0.50f);
                        path.lineTo(w * 0.80f, h * 0.76f);
                        canvas.drawPath(path, strokePaint);
                        break;

                    case FORWARD:
                        path.moveTo(w * 0.20f, h * 0.24f);
                        path.lineTo(w * 0.48f, h * 0.50f);
                        path.lineTo(w * 0.20f, h * 0.76f);
                        path.moveTo(w * 0.52f, h * 0.24f);
                        path.lineTo(w * 0.80f, h * 0.50f);
                        path.lineTo(w * 0.52f, h * 0.76f);
                        canvas.drawPath(path, strokePaint);
                        break;
                }
            }

            @Override
            public void setAlpha(int alpha) {
                strokePaint.setAlpha(alpha);
                fillPaint.setAlpha(alpha);
            }

            @Override
            public void setColorFilter(@Nullable ColorFilter colorFilter) {
                strokePaint.setColorFilter(colorFilter);
                fillPaint.setColorFilter(colorFilter);
            }

            @Override
            public int getOpacity() {
                return PixelFormat.TRANSLUCENT;
            }
        };
    }

    private Button createHudButton(String text, VectorIcon icon, int bgColor) {
        Button btn = new Button(activity);
        btn.setId(View.generateViewId());
        btn.setText(text);
        btn.setAllCaps(false);
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setPadding(dp(12), dp(6), dp(12), dp(6));
        btn.setMinimumHeight(dp(38));
        btn.setMinimumWidth(0);
        btn.setFocusable(true);
        btn.setFocusableInTouchMode(false);
        btn.setCompoundDrawablesRelativeWithIntrinsicBounds(
            createVectorIcon(icon, Color.WHITE, 16), null, null, null
        );
        btn.setCompoundDrawablePadding(dp(6));

        GradientDrawable normal = new GradientDrawable();
        normal.setColor(bgColor);
        normal.setCornerRadius(dp(10));
        normal.setStroke(dp(1), Color.parseColor("#44FFFFFF"));

        GradientDrawable focused = new GradientDrawable();
        focused.setColor(Color.parseColor("#DC2626"));
        focused.setCornerRadius(dp(10));
        focused.setStroke(dp(2), Color.WHITE);

        StateListDrawable states = new StateListDrawable();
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
            qualityBtn.setText("4K HDR");
        } else if ("1080p".equals(preferredQuality)) {
            qualityBtn.setText("1080p FHD");
        } else if ("720p".equals(preferredQuality)) {
            qualityBtn.setText("720p HD");
        } else if ("480p".equals(preferredQuality)) {
            qualityBtn.setText("480p SD");
        } else {
            qualityBtn.setText("Якість: Авто");
        }
    }

    private void updatePlayPauseButton() {
        boolean playing = player != null && player.isPlaying();
        playPauseBtn.setText(playing ? "Пауза" : "Пуск");
        playPauseBtn.setCompoundDrawablesRelativeWithIntrinsicBounds(
            createVectorIcon(playing ? VectorIcon.PAUSE : VectorIcon.PLAY, Color.WHITE, 16),
            null, null, null
        );
    }

    private void setHudVisibleState(boolean visible) {
        isHudVisible = visible;
        int v = visible ? View.VISIBLE : View.GONE;
        topBar.setVisibility(v);
        bottomBar.setVisibility(v);
    }

    private void showControllerHud(boolean autoHide) {
        setHudVisibleState(true);
        updatePlayPauseButton();
        if (autoHide) {
            scheduleAutoHideHud();
        } else {
            cancelAutoHideHud();
        }
    }

    private void hideControllerHud() {
        cancelAutoHideHud();
        if (activeDialog != null && activeDialog.isShowing()) {
            return;
        }
        setHudVisibleState(false);
        rootContainer.requestFocus();
    }

    private void cancelAutoHideHud() {
        mainHandler.removeCallbacks(hideHudTask);
    }

    private void scheduleAutoHideHud() {
        cancelAutoHideHud();
        if (player != null && player.isPlaying() && (activeDialog == null || !activeDialog.isShowing())) {
            mainHandler.postDelayed(hideHudTask, isTvMode ? 5500L : 4200L);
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

            dismissActiveDialog();

            isShowing = true;
            isTvMode = isTvDevice;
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
            bottomAudioBtn.setVisibility(liveStream && audioLabels.isEmpty() ? View.GONE : View.VISIBLE);
            serverBtn.setVisibility(serverEntries.size() > 1 ? View.VISIBLE : View.GONE);
            webFallbackBtn.setVisibility(liveStream ? View.GONE : View.VISIBLE);
            rewindBtn.setVisibility(liveStream ? View.GONE : View.VISIBLE);
            forwardBtn.setVisibility(liveStream ? View.GONE : View.VISIBLE);
            seekBar.setEnabled(!liveStream);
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

        // Snappy startup (500ms) + 15s back buffer so -10s rewind is instant without network stall
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(10000, 35000, 500, 1200)
            .setBackBuffer(15000, false)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build();

        if (trackSelector == null) {
            trackSelector = new DefaultTrackSelector(activity);
        }
        DefaultTrackSelector.Parameters.Builder paramBuilder = trackSelector.buildUponParameters()
            .setPreferredAudioLanguage(preferredAudioLang);
        applyQualityConstraintToBuilder(paramBuilder, preferredQuality);
        trackSelector.setParameters(paramBuilder);

        Map<String, String> headers = new HashMap<>();
        headers.put(
            "User-Agent",
            "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36"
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

        OkHttpDataSource.Factory httpFactory = new OkHttpDataSource.Factory(getSharedOkHttpClient())
            .setDefaultRequestProperties(headers);
        DefaultMediaSourceFactory mediaSourceFactory = new DefaultMediaSourceFactory(httpFactory);

        boolean createdNewPlayer = false;
        if (player == null) {
            createdNewPlayer = true;
            player = new ExoPlayer.Builder(activity)
                .setLoadControl(loadControl)
                .setTrackSelector(trackSelector)
                .setMediaSourceFactory(mediaSourceFactory)
                .build();
            playerView.setPlayer(player);
        } else {
            player.stop();
        }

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

        player.setMediaSource(mediaSourceFactory.createMediaSource(itemBuilder.build()));
        if (!liveStream && startSeconds > 3.0) {
            player.seekTo(Math.round(startSeconds * 1000.0));
        }

        if (createdNewPlayer) player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (activeSessionId == 0L) return;
                if (playbackState == Player.STATE_BUFFERING) {
                    loadingSpinner.setVisibility(View.VISIBLE);
                } else if (playbackState == Player.STATE_READY) {
                    loadingSpinner.setVisibility(View.GONE);
                    if (!appliedInitialTracks) {
                        appliedInitialTracks = true;
                        applyPreferredAudioTrack();
                        applyPreferredVideoQuality();
                    }
                    updatePlayPauseButton();
                    if (player != null) {
                        updateTimeAndSeekUi(player.getCurrentPosition(), player.getDuration(), player.getBufferedPosition());
                    }
                } else if (playbackState == Player.STATE_ENDED) {
                    loadingSpinner.setVisibility(View.GONE);
                    updatePlayPauseButton();
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                updatePlayPauseButton();
                if (!isPlaying && isHudVisible) {
                    cancelAutoHideHud();
                } else if (isPlaying && isHudVisible) {
                    scheduleAutoHideHud();
                }
            }

            @Override
            public void onTracksChanged(Tracks tracks) {
                updateAudioButtonVisibility(tracks);
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                loadingSpinner.setVisibility(View.GONE);

                if (hasSubtitlesAttached && !retriedWithoutSubtitles) {
                    retriedWithoutSubtitles = true;
                    double resumePos = player != null ? Math.max(currentStartSec, player.getCurrentPosition() / 1000.0) : currentStartSec;
                    releasePlayerOnly();
                    startExoPlayerInstance(currentUrl, resumePos, currentReferer, "", isLive, activeSessionId);
                    return;
                }

                String msg = error.getMessage() != null ? error.getMessage() : "ExoPlayer error";
                closeWithError(msg);
            }
        });

        player.prepare();
        player.play();
        if (isTvMode) {
            // Briefly show TV HUD hint & focus Play/Pause so user immediately sees remote controls!
            showControllerHud(true);
            playPauseBtn.requestFocus();
        } else {
            hideControllerHud();
        }
        String qTag = "auto".equals(preferredQuality) ? "AUTO" : preferredQuality;
        showOsd("ExoPlayer • " + (liveStream ? "LIVE" : qTag) + (isTvMode ? " • Натисніть Вгору/Вниз для меню" : ""));

        mainHandler.removeCallbacks(progressTicker);
        mainHandler.postDelayed(progressTicker, 800);
    }

    private void togglePlayPause() {
        if (player == null) return;
        if (player.isPlaying()) {
            player.pause();
            showOsd("Пауза");
            showControllerHud(false);
        } else {
            player.play();
            showOsd("Відтворення");
            showControllerHud(true);
        }
        updatePlayPauseButton();
    }

    private void seekByMs(long deltaMs) {
        if (player == null || isLive) return;
        long dur = player.getDuration();
        long target = Math.max(0L, player.getCurrentPosition() + deltaMs);
        if (dur > 0) target = Math.min(dur, target);
        player.seekTo(target);
        updateTimeAndSeekUi(target, dur, player.getBufferedPosition());
    }

    private void updateTimeAndSeekUi(long posMs, long durMs, long bufMs) {
        if (isSeekingFromTouch) return;
        if (isLive || durMs <= 0) {
            timeCurrentView.setText(isLive ? "LIVE" : formatTimeMs(posMs));
            timeDurationView.setText(isLive ? "ЕФІР" : "--:--");
            seekBar.setProgress(isLive ? 1000 : 0);
            return;
        }
        timeCurrentView.setText(formatTimeMs(posMs));
        timeDurationView.setText(formatTimeMs(durMs));
        int prog = (int) Math.max(0L, Math.min(1000L, (posMs * 1000L) / durMs));
        int secProg = (int) Math.max(0L, Math.min(1000L, (bufMs * 1000L) / durMs));
        seekBar.setProgress(prog);
        seekBar.setSecondaryProgress(secProg);
    }

    private static String formatTimeMs(long ms) {
        if (ms <= 0) return "00:00";
        long totalSec = ms / 1000L;
        long h = totalSec / 3600L;
        long m = (totalSec % 3600L) / 60L;
        long s = totalSec % 60L;
        if (h > 0) {
            return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
        }
        return String.format(Locale.US, "%02d:%02d", m, s);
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
        int vis = (audioCount > 1 || !audioLabels.isEmpty()) ? View.VISIBLE : View.GONE;
        audioBtn.setVisibility(vis);
        bottomAudioBtn.setVisibility(vis);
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

    private String tagForLang(String lang) {
        if ("en".equals(lang)) return "EN";
        if ("pl".equals(lang)) return "PL";
        if ("es".equals(lang)) return "ES";
        if ("ru".equals(lang)) return "RU";
        return "UA";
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
            showOsd("[" + tagForLang(targetLang) + "] Озвучка: " + target.label);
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
            String badge = height >= 2000 ? height + "p (4K UHD)"
                : height >= 1000 ? height + "p (Full HD)"
                : height >= 700 ? height + "p (HD)"
                : height + "p (SD)";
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

    private interface OptionSelectCallback {
        void onSelect(int index);
    }

    private void dismissActiveDialog() {
        if (activeDialog != null) {
            try {
                if (activeDialog.isShowing()) activeDialog.dismiss();
            } catch (Exception ignored) {}
            activeDialog = null;
        }
    }

    /**
     * Dark high-contrast TV/Projector & Touch option picker dialog (consistent across all Android ROMs).
     */
    private void showCinemaSelectionDialog(String title, List<String> options, int checkedIndex, OptionSelectCallback callback) {
        dismissActiveDialog();
        cancelAutoHideHud();

        Dialog dlg = new Dialog(activity);
        dlg.requestWindowFeature(Window.FEATURE_NO_TITLE);
        activeDialog = dlg;

        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(18), dp(16), dp(18), dp(14));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#0B101D"));
        cardBg.setCornerRadius(dp(18));
        cardBg.setStroke(dp(1), Color.parseColor("#44FFFFFF"));
        card.setBackground(cardBg);

        TextView titleTv = new TextView(activity);
        titleTv.setText(title);
        titleTv.setTextColor(Color.WHITE);
        titleTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        titleTv.setTypeface(Typeface.DEFAULT_BOLD);
        titleTv.setPadding(dp(4), 0, dp(4), dp(12));
        card.addView(titleTv);

        ScrollView scroll = new ScrollView(activity);
        int maxListH = Math.round(activity.getResources().getDisplayMetrics().heightPixels * 0.56f);
        scroll.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        LinearLayout listLayout = new LinearLayout(activity);
        listLayout.setOrientation(LinearLayout.VERTICAL);

        View initialFocusView = null;
        for (int i = 0; i < options.size(); i++) {
            final int idx = i;
            boolean isSelected = (i == checkedIndex);
            Button itemBtn = new Button(activity);
            itemBtn.setAllCaps(false);
            itemBtn.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            itemBtn.setText((isSelected ? "✓  " : "    ") + options.get(i));
            itemBtn.setTextColor(isSelected ? Color.WHITE : Color.parseColor("#E2E8F0"));
            itemBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            itemBtn.setTypeface(isSelected ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            itemBtn.setPadding(dp(14), dp(10), dp(14), dp(10));
            itemBtn.setMinimumHeight(dp(46));
            itemBtn.setFocusable(true);
            itemBtn.setFocusableInTouchMode(false);

            GradientDrawable normBg = new GradientDrawable();
            normBg.setColor(Color.parseColor(isSelected ? "#99DC2626" : "#18FFFFFF"));
            normBg.setCornerRadius(dp(12));
            normBg.setStroke(dp(1), Color.parseColor(isSelected ? "#EF4444" : "#22FFFFFF"));

            GradientDrawable focBg = new GradientDrawable();
            focBg.setColor(Color.parseColor("#DC2626"));
            focBg.setCornerRadius(dp(12));
            focBg.setStroke(dp(2), Color.WHITE);

            StateListDrawable states = new StateListDrawable();
            states.addState(new int[] { android.R.attr.state_focused }, focBg);
            states.addState(new int[] { android.R.attr.state_pressed }, focBg);
            states.addState(new int[] {}, normBg);
            itemBtn.setBackground(states);

            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            );
            lp.bottomMargin = dp(8);
            itemBtn.setLayoutParams(lp);
            itemBtn.setOnClickListener(v -> {
                dlg.dismiss();
                callback.onSelect(idx);
                scheduleAutoHideHud();
            });
            listLayout.addView(itemBtn);

            if (isSelected || initialFocusView == null) {
                initialFocusView = itemBtn;
            }
        }
        scroll.addView(listLayout);
        card.addView(scroll, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            options.size() > 6 ? maxListH : ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        Button closeBtn = createHudButton("Закрити", VectorIcon.BACK, Color.parseColor("#33FFFFFF"));
        LinearLayout.LayoutParams closeLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        closeLp.topMargin = dp(6);
        closeBtn.setLayoutParams(closeLp);
        closeBtn.setOnClickListener(v -> dlg.dismiss());
        card.addView(closeBtn);

        dlg.setContentView(card);
        if (dlg.getWindow() != null) {
            dlg.getWindow().setBackgroundDrawableResource(android.R.color.transparent);
            int dlgW = Math.min(dp(440), Math.round(activity.getResources().getDisplayMetrics().widthPixels * 0.88f));
            dlg.getWindow().setLayout(dlgW, ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        dlg.setOnDismissListener(d -> {
            if (activeDialog == dlg) activeDialog = null;
            scheduleAutoHideHud();
        });
        dlg.show();
        if (initialFocusView != null) {
            initialFocusView.requestFocus();
        }
    }

    private void showQuickMenuDialog() {
        List<String> items = new ArrayList<>();
        items.add("Меню фільму (Серії, Торренти, Схожі, Сервери)");
        items.add("Вибір якості відео (" + ("auto".equals(preferredQuality) ? "Авто" : preferredQuality) + ")");
        items.add("Вибір озвучення / мови");
        items.add("Субтитри");
        if (serverEntries.size() > 1) {
            items.add("Змінити сервер (" + serverEntries.size() + ")");
        }
        items.add("Формат екрана (Fit / Zoom / 16:9)");
        if (!isLive) {
            items.add("Веб-плеєр (додаткові фільтри, HDR і буст звуку)");
        }

        showCinemaSelectionDialog("Меню програвача", items, 0, idx -> {
            int offset = 0;
            if (idx == offset++) {
                close(false);
                return;
            }
            if (idx == offset++) {
                showQualityDialog();
                return;
            }
            if (idx == offset++) {
                showAudioDialog();
                return;
            }
            if (idx == offset++) {
                showSubtitleDialog();
                return;
            }
            if (serverEntries.size() > 1 && idx == offset++) {
                showServerDialog();
                return;
            }
            if (idx == offset++) {
                cycleAspectMode();
                return;
            }
            if (!isLive && idx == offset) {
                close(true);
            }
        });
    }

    private void showQualityDialog() {
        if (player == null || trackSelector == null) return;
        List<VideoQualityEntry> entries = collectVideoQualities(player.getCurrentTracks());

        List<String> labels = new ArrayList<>();
        labels.add("Авто (Макс. якість під мережу)");

        int checked = "auto".equals(preferredQuality) ? 0 : -1;

        if (!entries.isEmpty()) {
            for (int i = 0; i < entries.size(); i++) {
                VideoQualityEntry e = entries.get(i);
                labels.add(e.displayLabel());
                if (!"auto".equals(preferredQuality) && e.selected && checked < 0) {
                    checked = i + 1;
                }
            }
        } else {
            String[] presets = new String[] { "1080p", "720p", "480p" };
            String[] presetLabels = new String[] {
                "1080p Full HD",
                "720p HD Ready",
                "480p SD Економ"
            };
            for (int i = 0; i < presets.length; i++) {
                labels.add(presetLabels[i]);
                if (presets[i].equals(preferredQuality)) {
                    checked = i + 1;
                }
            }
        }

        if (checked < 0) checked = 0;

        showCinemaSelectionDialog("Вибір якості відео", labels, checked, which -> {
            DefaultTrackSelector.Parameters.Builder builder = trackSelector.buildUponParameters();
            builder.clearOverridesOfType(C.TRACK_TYPE_VIDEO);

            if (which == 0) {
                preferredQuality = "auto";
                builder.clearVideoSizeConstraints();
                trackSelector.setParameters(builder);
                updateQualityButtonLabel();
                listener.onQualitySelected("auto");
                showOsd("Якість: Авто (Найкраща)");
            } else if (!entries.isEmpty() && which - 1 < entries.size()) {
                VideoQualityEntry picked = entries.get(which - 1);
                preferredQuality = picked.qualityCode();
                builder.clearVideoSizeConstraints();
                builder.addOverride(new TrackSelectionOverride(picked.group, picked.trackIndex));
                trackSelector.setParameters(builder);
                updateQualityButtonLabel();
                listener.onQualitySelected(preferredQuality);
                showOsd("Якість: " + picked.height + "p");
            } else {
                String[] presets = new String[] { "1080p", "720p", "480p" };
                int idx = Math.max(0, Math.min(presets.length - 1, which - 1));
                preferredQuality = presets[idx];
                applyQualityConstraintToBuilder(builder, preferredQuality);
                trackSelector.setParameters(builder);
                updateQualityButtonLabel();
                listener.onQualitySelected(preferredQuality);
                showOsd("Якість: " + preferredQuality);
            }
        });
    }

    private void showServerDialog() {
        if (serverEntries.isEmpty()) {
            showOsd("Доступний лише 1 сервер");
            return;
        }
        List<String> labels = new ArrayList<>();
        int checked = 0;
        for (int i = 0; i < serverEntries.size(); i++) {
            ServerEntry s = serverEntries.get(i);
            labels.add(s.badge.isEmpty() ? s.name : (s.name + " [" + s.badge + "]"));
            if (s.id.equals(activeServerId)) {
                checked = i;
            }
        }
        showCinemaSelectionDialog("Вибір джерела / сервера", labels, checked, which -> {
            ServerEntry picked = serverEntries.get(which);
            if (!picked.id.equals(activeServerId)) {
                activeServerId = picked.id;
                showOsd("Перемикання на " + picked.name + "...");
                listener.onServerSelected(picked.id);
            }
        });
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
        List<String> labels = new ArrayList<>();
        int checked = 0;
        for (int i = 0; i < entries.size(); i++) {
            labels.add(entries.get(i).label);
            if (entries.get(i).selected) checked = i;
        }
        showCinemaSelectionDialog("Вибір озвучення", labels, checked, which -> {
            selectTrackEntry(C.TRACK_TYPE_AUDIO, entries.get(which));
            showOsd("Озвучка: " + entries.get(which).label);
        });
    }

    private void showSubtitleDialog() {
        if (player == null) return;
        List<TrackSelectionEntry> entries = collectTrackEntries(player.getCurrentTracks(), C.TRACK_TYPE_TEXT);
        List<String> labels = new ArrayList<>();
        labels.add("Вимкнено");
        int checked = 0;
        for (int i = 0; i < entries.size(); i++) {
            labels.add(entries.get(i).label);
            if (entries.get(i).selected) checked = i + 1;
        }
        showCinemaSelectionDialog("Субтитри", labels, checked, which -> {
            if (which == 0) {
                if (trackSelector != null) {
                    trackSelector.setParameters(
                        trackSelector.buildUponParameters().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    );
                }
                showOsd("Субтитри вимкнено");
            } else {
                selectTrackEntry(C.TRACK_TYPE_TEXT, entries.get(which - 1));
                showOsd("Субтитри: " + entries.get(which - 1).label);
            }
        });
    }

    private void cycleAspectMode() {
        if (currentResizeMode == AspectRatioFrameLayout.RESIZE_MODE_FIT) {
            currentResizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM;
            aspectBtn.setText("Екран: Zoom");
            showOsd("Екран: Заповнити (Без смуг)");
        } else if (currentResizeMode == AspectRatioFrameLayout.RESIZE_MODE_ZOOM) {
            currentResizeMode = AspectRatioFrameLayout.RESIZE_MODE_FILL;
            aspectBtn.setText("Екран: 16:9");
            showOsd("Екран: Розтягнути (16:9)");
        } else {
            currentResizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT;
            aspectBtn.setText("Екран: Ориг.");
            showOsd("Екран: Оригінал (Fit)");
        }
        playerView.setResizeMode(currentResizeMode);
        scheduleAutoHideHud();
    }

    private void showOsd(String msg) {
        mainHandler.removeCallbacks(hideOsdTask);
        osdView.setText(msg);
        osdView.setVisibility(View.VISIBLE);
        mainHandler.postDelayed(hideOsdTask, 1900);
    }

    public boolean handleKeyEvent(KeyEvent event) {
        if (!isShowing || event == null) return false;
        int keyCode = event.getKeyCode();
        int action = event.getAction();

        if (keyCode == KeyEvent.KEYCODE_BACK || keyCode == KeyEvent.KEYCODE_ESCAPE) {
            if (SystemClock.uptimeMillis() - shownAtUptimeMs < 450) {
                return true;
            }
            if (action == KeyEvent.ACTION_DOWN) {
                sawBackDown = true;
                return true;
            }
            if (action == KeyEvent.ACTION_UP && sawBackDown) {
                sawBackDown = false;
                if (activeDialog != null && activeDialog.isShowing()) {
                    dismissActiveDialog();
                    return true;
                }
                if (isHudVisible && isTvMode) {
                    hideControllerHud();
                    return true;
                }
                close(false);
            }
            return true;
        }

        if (action == KeyEvent.ACTION_DOWN) {
            if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE ||
                keyCode == KeyEvent.KEYCODE_MEDIA_PLAY ||
                keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) {
                if (player != null) {
                    if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY) player.play();
                    else if (keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) player.pause();
                    else togglePlayPause();
                    if (keyCode != KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
                        updatePlayPauseButton();
                        showOsd(player.isPlaying() ? "Відтворення" : "Пауза");
                        showControllerHud(true);
                    }
                }
                return true;
            }

            if (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_SETTINGS) {
                showControllerHud(false);
                showQuickMenuDialog();
                return true;
            }

            if (!isHudVisible) {
                if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
                    keyCode == KeyEvent.KEYCODE_ENTER ||
                    keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER) {
                    togglePlayPause();
                    playPauseBtn.requestFocus();
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_MEDIA_REWIND) {
                    if (!isLive) {
                        seekByMs(-10_000L);
                        showOsd("<< -10с");
                    } else {
                        showControllerHud(true);
                    }
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT || keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
                    if (!isLive) {
                        seekByMs(10_000L);
                        showOsd(">> +10с");
                    } else {
                        showControllerHud(true);
                    }
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_DPAD_UP) {
                    showControllerHud(true);
                    movieMenuBtn.requestFocus();
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN) {
                    showControllerHud(true);
                    playPauseBtn.requestFocus();
                    return true;
                }
            } else {
                // HUD is visible: keep it alive and handle SeekBar Left/Right cleanly
                scheduleAutoHideHud();
                View focused = rootContainer.findFocus();
                if (focused == seekBar && (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT)) {
                    if (!isLive) {
                        long delta = keyCode == KeyEvent.KEYCODE_DPAD_RIGHT ? 10_000L : -10_000L;
                        seekByMs(delta);
                        showOsd(delta > 0 ? ">> +10с" : "<< -10с");
                    }
                    return true;
                }
                if (focused == null) {
                    playPauseBtn.requestFocus();
                    return true;
                }
            }
        }

        // Let Android focus engine navigate topBar <-> seekBar <-> bottomBar cleanly
        rootContainer.dispatchKeyEvent(event);
        return true;
    }

    public void close(boolean fallbackToWeb) {
        synchronized (this) {
            activeSessionId++;
        }
        mainHandler.post(() -> {
            if (!isShowing) return;
            dismissActiveDialog();
            double curSec = player != null ? Math.max(0.0, player.getCurrentPosition() / 1000.0) : 0.0;
            double durSec = (player != null && player.getDuration() > 0) ? player.getDuration() / 1000.0 : 0.0;
            releasePlayerOnly();
            isShowing = false;
            setHudVisibleState(false);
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
            dismissActiveDialog();
            releasePlayerOnly();
            isShowing = false;
            setHudVisibleState(false);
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
            dismissActiveDialog();
            releasePlayerOnly();
            isShowing = false;
            setHudVisibleState(false);
            rootContainer.setVisibility(View.GONE);
            listener.onError(reason);
        });
    }

    public void releasePlayerOnly() {
        mainHandler.removeCallbacks(progressTicker);
        mainHandler.removeCallbacks(hideOsdTask);
        mainHandler.removeCallbacks(hideHudTask);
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
            updatePlayPauseButton();
        }
    }
}
