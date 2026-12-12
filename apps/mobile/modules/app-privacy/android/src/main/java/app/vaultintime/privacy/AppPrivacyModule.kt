package app.vaultintime.privacy

import android.view.WindowManager.LayoutParams.FLAG_SECURE
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class AppPrivacyModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VaultAppPrivacy")

    AsyncFunction("setCaptureBlocked") { blocked: Boolean ->
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      if (blocked) {
        activity.window.addFlags(FLAG_SECURE)
      } else {
        activity.window.clearFlags(FLAG_SECURE)
      }
    }.runOnQueue(Queues.MAIN)
  }
}
