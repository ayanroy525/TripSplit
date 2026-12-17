package com.tripsplit.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Native settings screen for the device-credential app lock.
 *
 * <p>Turning the lock OFF always requires the device credential first, even
 * when this screen is opened directly (launcher shortcut or an external
 * intent), so it can never be used to bypass the lock.
 */
public class AppLockActivity extends Activity {

    private static final int REQ_CONFIRM_DISABLE = 2001;

    private Switch toggle;
    private boolean suppressToggle;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setTitle("App lock settings");

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(48, 48, 48, 48);

        TextView title = new TextView(this);
        title.setText("App lock");
        title.setTextSize(22);
        title.setTextColor(0xFFF8FAFC);
        root.addView(title);

        TextView description = new TextView(this);
        description.setText("Require your device PIN, pattern, or biometrics when "
                + "opening TripSplit or returning to it after a minute away. "
                + "TripSplit never stores your PIN.");
        description.setTextColor(0xFFCBD5E1);
        description.setTextSize(14);
        LinearLayout.LayoutParams descParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        descParams.topMargin = 16;
        root.addView(description, descParams);

        toggle = new Switch(this);
        toggle.setText("Require device lock");
        toggle.setTextColor(0xFFF8FAFC);
        toggle.setChecked(AppLock.isEnabled(this));
        LinearLayout.LayoutParams toggleParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        toggleParams.topMargin = 32;
        root.addView(toggle, toggleParams);

        toggle.setOnCheckedChangeListener((button, checked) -> {
            if (suppressToggle) return;
            if (checked) {
                if (!AppLock.deviceHasCredential(this)) {
                    setToggle(false);
                    Toast.makeText(this, "Set a device lock screen first", Toast.LENGTH_LONG).show();
                    return;
                }
                AppLock.setEnabled(this, true);
                return;
            }
            if (!AppLock.isEnabled(this)) return;
            // Disabling is a security downgrade: confirm the device credential.
            setToggle(true);
            confirmBeforeDisable();
        });

        Button done = new Button(this);
        done.setText("Done");
        LinearLayout.LayoutParams doneParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        doneParams.topMargin = 24;
        root.addView(done, doneParams);
        done.setOnClickListener(v -> {
            setResult(RESULT_OK);
            finish();
        });

        setContentView(root);
    }

    private void setToggle(boolean checked) {
        suppressToggle = true;
        toggle.setChecked(checked);
        suppressToggle = false;
    }

    private void confirmBeforeDisable() {
        KeyguardManager keyguard = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        Intent confirm = keyguard == null ? null : keyguard.createConfirmDeviceCredentialIntent(
                "Turn off app lock", "Confirm your device credential");
        if (confirm == null) {
            // No credential enrolled: the lock could never be satisfied anyway.
            AppLock.setEnabled(this, false);
            setToggle(false);
            return;
        }
        startActivityForResult(confirm, REQ_CONFIRM_DISABLE);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_CONFIRM_DISABLE) return;
        if (resultCode == RESULT_OK) {
            AppLock.setEnabled(this, false);
            AppLock.markUnlocked(this);
            setToggle(false);
            Toast.makeText(this, "App lock turned off", Toast.LENGTH_SHORT).show();
        }
    }
}
