package expo.modules.t3nativecontrols

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.text.method.PasswordTransformationMethod
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class T3SecretInputModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3SecretInput")

    View(T3SecretInputView::class) {
      Prop("value") { view: T3SecretInputView, value: String -> view.setValue(value) }
      Prop("placeholder") { view: T3SecretInputView, value: String ->
        view.input.hint = value
      }
      Prop("inputLabel") { view: T3SecretInputView, value: String ->
        view.input.contentDescription = value
      }
      Prop("textColor") { view: T3SecretInputView, value: Int -> view.input.setTextColor(value) }
      Prop("placeholderColor") { view: T3SecretInputView, value: Int ->
        view.input.setHintTextColor(value)
      }
      Prop("cursorColor") { view: T3SecretInputView, value: Int -> view.setCursorColor(value) }
      Prop("fontSize") { view: T3SecretInputView, value: Float ->
        view.input.setTextSize(TypedValue.COMPLEX_UNIT_DIP, value)
      }
      Prop("editable") { view: T3SecretInputView, value: Boolean -> view.input.isEnabled = value }
      Prop("revealed") { view: T3SecretInputView, value: Boolean -> view.setRevealed(value) }
      Prop("returnKey") { view: T3SecretInputView, value: String ->
        view.input.imeOptions =
          if (value == "next") EditorInfo.IME_ACTION_NEXT else EditorInfo.IME_ACTION_DONE
      }
      Events("onChangeText", "onSubmit")

      AsyncFunction("focus") { view: T3SecretInputView -> view.focusInput() }
    }
  }
}

class T3SecretInputView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  val input = object : EditText(context) {
    override fun getAutofillType(): Int = View.AUTOFILL_TYPE_NONE
  }
  private val onChangeText by EventDispatcher()
  private val onSubmit by EventDispatcher()
  private var applyingValue = false

  private val unechoed = ArrayDeque<String>()

  init {
    input.background = null
    input.setPadding(0, 0, 0, 0)
    input.gravity = Gravity.CENTER_VERTICAL or Gravity.START
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      input.importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO
    }
    input.imeOptions = EditorInfo.IME_ACTION_DONE
    input.inputType =
      InputType.TYPE_CLASS_TEXT or
      InputType.TYPE_TEXT_VARIATION_PASSWORD or
      InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
    input.typeface = Typeface.DEFAULT
    input.setTextColor(Color.BLACK)
    input.setHintTextColor(Color.GRAY)
    input.addTextChangedListener(
      object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
        override fun afterTextChanged(s: Editable?) {
          if (applyingValue) return
          val value = s?.toString() ?: ""
          unechoed.addLast(value)
          onChangeText(mapOf("value" to value))
        }
      }
    )
    input.setOnEditorActionListener { _, actionId, event ->
      if (
        actionId == EditorInfo.IME_ACTION_DONE ||
        actionId == EditorInfo.IME_ACTION_NEXT ||
        event?.keyCode == KeyEvent.KEYCODE_ENTER
      ) {
        if (event == null || event.action == KeyEvent.ACTION_DOWN) {
          onSubmit(mapOf("value" to input.text.toString()))
        }
        true
      } else {
        false
      }
    }
    addView(
      input,
      LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    )
  }

  fun setValue(value: String) {
    val echoed = unechoed.indexOf(value)
    if (echoed >= 0) {
      repeat(echoed + 1) { unechoed.removeFirst() }
      return
    }
    unechoed.clear()
    if (input.text.toString() == value) return
    applyingValue = true
    input.setText(value)
    input.setSelection(input.text.length)
    applyingValue = false
  }

  fun setRevealed(revealed: Boolean) {
    val method = if (revealed) null else PasswordTransformationMethod.getInstance()
    if (input.transformationMethod == method) return
    val start = input.selectionStart
    val end = input.selectionEnd
    applyingValue = true
    input.transformationMethod = method
    if (start >= 0 && end >= 0) input.setSelection(start, end)
    applyingValue = false
  }

  fun focusInput() {
    input.requestFocus()
    val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    imm?.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
  }

  fun setCursorColor(color: Int) {
    input.highlightColor = Color.argb(0x52, Color.red(color), Color.green(color), Color.blue(color))
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return

    input.textCursorDrawable = input.textCursorDrawable?.mutate()?.apply { setTint(color) }
    input.textSelectHandle?.mutate()?.setTint(color)
    input.textSelectHandleLeft?.mutate()?.setTint(color)
    input.textSelectHandleRight?.mutate()?.setTint(color)
  }
}
