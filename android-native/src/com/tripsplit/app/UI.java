package com.tripsplit.app;

import android.app.AlertDialog;
import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.Locale;

/** Programmatic view helpers: no XML layouts, no AndroidX, one small APK. */
final class UI {

    static final int BG = 0xFF0F172A;
    static final int SURFACE = 0xFF1E293B;
    static final int SURFACE_2 = 0xFF334155;
    static final int TEXT = 0xFFF8FAFC;
    static final int MUTED = 0xFFCBD5E1;
    static final int ACCENT = 0xFF14B8A6;
    static final int DANGER = 0xFFF87171;

    private UI() {
    }

    static int dp(Context context, int value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value,
                context.getResources().getDisplayMetrics()));
    }

    static LinearLayout column(Context context) {
        LinearLayout layout = new LinearLayout(context);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    static LinearLayout row(Context context) {
        LinearLayout layout = new LinearLayout(context);
        layout.setOrientation(LinearLayout.HORIZONTAL);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    static LinearLayout.LayoutParams params(int height) {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, height);
    }

    /**
     * Circular profile photo with an initials fallback. Shows the member's
     * uploaded photo when {@code avatarUrl} loads, otherwise the colored initial.
     */
    static FrameLayout avatar(Context context, String name, String avatarColor, String avatarUrl, int sizeDp) {
        int size = dp(context, sizeDp);
        FrameLayout container = new FrameLayout(context);
        container.setLayoutParams(new LinearLayout.LayoutParams(size, size));

        GradientDrawable circle = new GradientDrawable();
        circle.setShape(GradientDrawable.OVAL);
        int color;
        try {
            color = avatarColor == null || avatarColor.trim().isEmpty()
                    ? ACCENT
                    : Color.parseColor(avatarColor.trim());
        } catch (IllegalArgumentException e) {
            color = ACCENT;
        }
        circle.setColor(color);
        container.setBackground(circle);

        String display = name == null ? "" : name.trim();
        String initial = display.isEmpty() ? "?" : display.substring(0, 1).toUpperCase(Locale.US);
        TextView initials = text(context, initial, Math.max(11f, sizeDp * 0.4f), 0xFFFFFFFF);
        initials.setTypeface(null, android.graphics.Typeface.BOLD);
        initials.setGravity(Gravity.CENTER);
        container.addView(initials, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        ImageView photo = new ImageView(context);
        photo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        photo.setVisibility(ImageView.GONE);
        container.addView(photo, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        Avatars.bind(photo, avatarUrl);
        return container;
    }

    static View gap(Context context, int dp) {
        View view = new View(context);
        view.setLayoutParams(params(dp(context, dp)));
        return view;
    }

    static TextView text(Context context, String value, float size, int color) {
        TextView view = new TextView(context);
        view.setText(value == null ? "" : value);
        view.setTextSize(size);
        view.setTextColor(color);
        return view;
    }

    static TextView heading(Context context, String value) {
        TextView view = text(context, value, 22, TEXT);
        view.setTypeface(null, android.graphics.Typeface.BOLD);
        return view;
    }

    static TextView subheading(Context context, String value) {
        TextView view = text(context, value, 17, TEXT);
        view.setTypeface(null, android.graphics.Typeface.BOLD);
        return view;
    }

    static TextView label(Context context, String value) {
        return text(context, value, 13, MUTED);
    }

    static Button button(Context context, String label) {
        Button button = new Button(context);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextColor(0xFFFFFFFF);
        GradientDrawable background = new GradientDrawable();
        background.setColor(ACCENT);
        background.setCornerRadius(dp(context, 10));
        button.setBackground(background);
        return button;
    }

    static Button secondaryButton(Context context, String label) {
        Button button = button(context, label);
        button.setTextColor(ACCENT);
        GradientDrawable background = new GradientDrawable();
        background.setColor(SURFACE_2);
        background.setCornerRadius(dp(context, 10));
        button.setBackground(background);
        return button;
    }

    static EditText input(Context context, String hint, boolean password, boolean multiline) {
        EditText field = new EditText(context);
        field.setHint(hint);
        field.setHintTextColor(0xFF94A3B8);
        field.setTextColor(TEXT);
        int type = password
                ? InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD
                : InputType.TYPE_CLASS_TEXT;
        if (multiline) type |= InputType.TYPE_TEXT_FLAG_MULTI_LINE;
        field.setInputType(type);
        field.setSingleLine(!multiline);
        field.setPadding(dp(context, 14), dp(context, 12), dp(context, 14), dp(context, 12));
        GradientDrawable background = new GradientDrawable();
        background.setColor(SURFACE);
        background.setCornerRadius(dp(context, 10));
        field.setBackground(background);
        return field;
    }

    static LinearLayout card(Context context) {
        LinearLayout card = column(context);
        card.setBackgroundColor(SURFACE);
        card.setPadding(dp(context, 16), dp(context, 16), dp(context, 16), dp(context, 16));
        GradientDrawable background = new GradientDrawable();
        background.setColor(SURFACE);
        background.setCornerRadius(dp(context, 12));
        card.setBackground(background);
        LinearLayout.LayoutParams params = params(LinearLayout.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = dp(context, 12);
        card.setLayoutParams(params);
        return card;
    }

    static void toast(Context context, String message) {
        Toast.makeText(context, message == null ? "Request failed" : message, Toast.LENGTH_LONG).show();
    }

    static void alert(Context context, String title, String message) {
        new AlertDialog.Builder(context)
                .setTitle(title)
                .setMessage(message == null ? "" : message)
                .setPositiveButton("OK", null)
                .show();
    }
}
