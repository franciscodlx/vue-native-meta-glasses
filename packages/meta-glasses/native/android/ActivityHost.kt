package dev.franciscodlx.nsmetaglasses

import android.app.Activity
import androidx.activity.result.contract.ActivityResultContract

/** What the controller needs from the screen: Meta AI flows start from an Activity. */
interface ActivityHost {
  val activity: Activity?

  /** Asks for a runtime permission; true when granted. */
  suspend fun requestPermission(permission: String): Boolean

  /** Runs an activity result contract and waits for its result. */
  suspend fun <I, O> launchForResult(contract: ActivityResultContract<I, O>, input: I): O?
}
