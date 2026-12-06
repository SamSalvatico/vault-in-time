package app.financiallife.language

import android.os.LocaleList
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class AppLanguageModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VaultAppLanguage")

    Function("preferredLanguages") {
      val locales = LocaleList.getDefault()
      (0 until locales.size()).map { locales[it].toLanguageTag() }
    }
  }
}
