package com.tripsplit.app;

import android.app.Activity;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

/** Native settings screen for the device-credential app lock. */
public class AppLockActivity extends Activity {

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

        Switch toggle = new Switch(this);
        toggle.setText("Require device lock");
        toggle.setTextColor(0xFFF8FAFC);
        toggle.setChecked(AppLock.isEnabled(this));
        LinearLayout.LayoutParams toggleParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        toggleParams.topMargin = 32;
        root.addView(toggle, toggleParams);

        toggle.setOnCheckedChangeListener((button, checked) -> {
            if (checked && !AppLock.deviceHasCredential(this)) {
                toggle.setChecked(false);
                Toast.makeText(this, "Set a device lock screen first", Toast.LENGTH_LONG).show();
                return;
            }
            AppLock.setEnabled(this, checked);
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
}
