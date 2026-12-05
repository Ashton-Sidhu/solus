package expo.modules.t3terminal

import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper

private const val MAX_DELETE_LENGTH = 1024


internal class TerminalSentText {
  private val text = StringBuilder()
  private var deletedHighSurrogate = false

  fun append(sent: CharSequence) {
    discardDeletedSurrogate()
    text.append(sent)
    if (text.length > MAX_DELETE_LENGTH) text.delete(0, text.length - MAX_DELETE_LENGTH)
  }

  fun removeUnits(units: Int): Int {
    val start = (text.length - units).coerceAtLeast(0)
    val removed = units - (text.length - start) + text.codePointCount(start, text.length) -
      if (deletedHighSurrogate && units > 0) 1 else 0
    deletedHighSurrogate = start > 0 && start < text.length &&
      Character.isHighSurrogate(text[start - 1]) && Character.isLowSurrogate(text[start])
    text.setLength(start)
    return removed
  }

  fun removeCodePoints(count: Int): Int {
    discardDeletedSurrogate()
    val known = count.coerceAtMost(text.codePointCount(0, text.length))
    text.setLength(text.offsetByCodePoints(text.length, -known))
    return count
  }

  private fun discardDeletedSurrogate() {
    if (deletedHighSurrogate) text.setLength(text.length - 1)
    deletedHighSurrogate = false
  }
}


internal class TerminalInputConnection(
  target: InputConnection,
  private val sentText: TerminalSentText,
  private val canTrackDeletes: () -> Boolean,
  private val sendDeletes: (count: Int) -> Unit
) : InputConnectionWrapper(target, true) {
  override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean {
    if (beforeLength > 0 && canTrackDeletes()) {
      forwardDeletes(sentText.removeUnits(beforeLength))
    }
    return super.deleteSurroundingText(beforeLength, afterLength)
  }

  override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int): Boolean {
    if (beforeLength > 0 && canTrackDeletes()) {
      forwardDeletes(sentText.removeCodePoints(beforeLength))
    }
    return super.deleteSurroundingTextInCodePoints(beforeLength, afterLength)
  }

  private fun forwardDeletes(count: Int) {
    sendDeletes(count.coerceAtMost(MAX_DELETE_LENGTH))
  }
}
