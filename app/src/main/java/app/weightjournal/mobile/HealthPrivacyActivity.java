package app.weightjournal.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;

public final class HealthPrivacyActivity extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        new AlertDialog.Builder(this).setTitle("How Hue uses Health Connect")
            .setMessage("Hue reads the health categories you choose to display readings on this phone. It requests steps, active calories, sleep, heart rate, body temperature, and oxygen saturation. You can also allow access to older readings. These readings stay in memory while you use Hue. Your weight journal is stored separately on this phone. You can change or revoke read access in Health Connect.")
            .setPositiveButton("Done",(dialog,which) -> finish()).setOnCancelListener(dialog -> finish()).show();
    }
}
