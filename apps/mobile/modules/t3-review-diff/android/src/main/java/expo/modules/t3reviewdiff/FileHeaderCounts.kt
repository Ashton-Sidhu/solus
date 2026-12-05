package expo.modules.t3reviewdiff

import android.graphics.Paint
import java.text.NumberFormat

internal class FileHeaderCounts(
  val additions: String?,
  val additionsWidth: Float,
  val deletions: String?,
  val deletionsWidth: Float,
  val width: Float
)

internal class FileHeaderCountCache(private val gapPx: Float) {
  private val countsByRowId = HashMap<String, FileHeaderCounts>()

  fun clear() = countsByRowId.clear()

  fun get(row: DiffRow, paint: Paint): FileHeaderCounts = countsByRowId.getOrPut(row.id) {
    val additions = if (row.additions > 0) "+${formatDiffCount(row.additions)}" else null
    val deletions = if (row.deletions > 0) "−${formatDiffCount(row.deletions)}" else null
    val additionsWidth = additions?.let(paint::measureText) ?: 0f
    val deletionsWidth = deletions?.let(paint::measureText) ?: 0f
    val gap = if (additions != null && deletions != null) gapPx else 0f
    FileHeaderCounts(
      additions,
      additionsWidth,
      deletions,
      deletionsWidth,
      additionsWidth + gap + deletionsWidth
    )
  }
}

private val diffCountFormat = NumberFormat.getIntegerInstance()

private fun formatDiffCount(count: Int): String = diffCountFormat.format(count.toLong())
