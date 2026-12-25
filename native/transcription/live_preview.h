#pragma once

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace solus_voice {

struct LiveText {
    std::string stable;
    std::string tentative;
};

inline bool is_ascii_alnum(unsigned char c) { return std::isalnum(c) != 0; }
inline bool is_ascii_space(unsigned char c) { return std::isspace(c) != 0; }

inline std::string trim_ascii(const char *raw) {
    if (!raw) return "";
    std::string text(raw);
    size_t start = 0;
    while (start < text.size() && is_ascii_space(static_cast<unsigned char>(text[start]))) ++start;
    size_t end = text.size();
    while (end > start && is_ascii_space(static_cast<unsigned char>(text[end - 1]))) --end;
    return text.substr(start, end - start);
}

inline bool has_alnum(const std::string &text) {
    for (unsigned char c : text) {
        if (is_ascii_alnum(c)) return true;
    }
    return false;
}

struct WordSpan {
    std::string norm;
    size_t start;
    size_t end;
    size_t alnum_end;
};

inline std::vector<WordSpan> tokenize_words(std::string_view text) {
    std::vector<WordSpan> words;
    size_t i = 0;
    while (i < text.size()) {
        while (i < text.size() && is_ascii_space(static_cast<unsigned char>(text[i]))) ++i;
        if (i >= text.size()) break;
        const size_t start = i;
        while (i < text.size() && !is_ascii_space(static_cast<unsigned char>(text[i]))) ++i;
        const size_t end = i;
        std::string norm;
        size_t alnum_end = start;
        for (size_t k = start; k < end; ++k) {
            const unsigned char c = static_cast<unsigned char>(text[k]);
            if (is_ascii_alnum(c)) {
                norm.push_back(static_cast<char>(std::tolower(c)));
                alnum_end = k + 1;
            }
        }
        if (!norm.empty()) words.push_back({ std::move(norm), start, end, alnum_end });
    }
    return words;
}

inline size_t advance_alnum_chars(const std::string &text, size_t start, size_t end, size_t count) {
    size_t seen = 0;
    for (size_t k = start; k < end; ++k) {
        if (is_ascii_alnum(static_cast<unsigned char>(text[k]))) {
            if (++seen == count) return k + 1;
        }
    }
    return end;
}

struct SuffixMatch {
    std::string suffix;
    bool matched = false;
};

inline SuffixMatch match_tentative_suffix(std::string_view committed, const std::string &preview, bool preview_from_start) {
    if (preview.empty() || !has_alnum(preview)) return { "", true };
    if (committed.empty()) return { preview, true };

    const auto c_words = tokenize_words(committed);
    const auto p_words = tokenize_words(preview);
    if (c_words.empty()) return { preview, true };
    if (p_words.empty()) return { "", true };

    const size_t max_k = std::min(c_words.size(), p_words.size());
    const size_t min_k = (!preview_from_start && c_words.size() >= 2) ? 2 : 1;

    size_t best_pos = std::string::npos;
    bool best_exact_last = false;
    for (size_t k = max_k; k >= min_k; --k) {
        const size_t c_base = c_words.size() - k;
        size_t best_j = std::string::npos;
        size_t best_dist = std::string::npos;
        bool exact_last = false;
        for (size_t j = 0; j + k <= p_words.size(); ++j) {
            bool match = true;
            for (size_t offset = 0; offset + 1 < k; ++offset) {
                if (c_words[c_base + offset].norm != p_words[j + offset].norm) {
                    match = false;
                    break;
                }
            }
            if (!match) continue;
            const auto &c_last = c_words.back().norm;
            const auto &p_last = p_words[j + k - 1].norm;
            const bool is_exact = (c_last == p_last);
            const bool is_prefix = !is_exact && c_last.size() >= 2 &&
                p_last.size() > c_last.size() && p_last.compare(0, c_last.size(), c_last) == 0;
            if (!is_exact && !is_prefix) continue;
            const size_t dist = preview_from_start
                ? (j + k >= c_words.size() ? j + k - c_words.size() : c_words.size() - (j + k))
                : (p_words.size() - (j + k));
            if (best_j == std::string::npos || (is_exact && !exact_last) ||
                (is_exact == exact_last && dist < best_dist)) {
                best_j = j;
                best_dist = dist;
                exact_last = is_exact;
            }
        }
        if (best_j != std::string::npos) {
            const auto &anchor = p_words[best_j + k - 1];
            best_pos = exact_last
                ? anchor.alnum_end
                : advance_alnum_chars(preview, anchor.start, anchor.end, c_words.back().norm.size());
            best_exact_last = exact_last;
            break;
        }
    }
    if (best_pos == std::string::npos) return { "", false };
    if (best_pos >= preview.size()) return { "", true };

    size_t pos = best_pos;
    if (best_exact_last) {
        const unsigned char last_c = static_cast<unsigned char>(committed.back());
        const bool committed_ends_punct = !is_ascii_alnum(last_c) && !is_ascii_space(last_c);
        if (committed_ends_punct) {
            while (pos < preview.size()) {
                const unsigned char ch = static_cast<unsigned char>(preview[pos]);
                if (is_ascii_alnum(ch) || is_ascii_space(ch)) break;
                ++pos;
            }
        }
    }
    if (pos >= preview.size()) return { "", true };
    std::string suffix = preview.substr(pos);
    if (!has_alnum(suffix)) return { "", true };
    return { std::move(suffix), true };
}

inline std::string tentative_suffix(const std::string &committed, const std::string &preview, bool preview_from_start) {
    return match_tentative_suffix(committed, preview, preview_from_start).suffix;
}

inline std::string strip_speculative_period(std::string text) {
    size_t end = text.size();
    while (end > 0 && is_ascii_space(static_cast<unsigned char>(text[end - 1]))) --end;
    if (end > 0 && text[end - 1] == '.' && (end < 2 || text[end - 2] != '.')) {
        text.erase(end - 1);
    }
    return text;
}

inline void append_text_piece(std::string &target, const std::string &piece) {
    if (piece.empty()) return;
    if (!target.empty()) {
        const unsigned char first = static_cast<unsigned char>(piece.front());
        const unsigned char last = static_cast<unsigned char>(target.back());
        if (!is_ascii_space(first) && !is_ascii_space(last) && is_ascii_alnum(first)) {
            target.push_back(' ');
        }
    }
    target += piece;
}

class AudioTracker {
public:
    static constexpr float speech_rms_threshold = 0.003f;
    static constexpr size_t frame_samples = 320;

    size_t first_speech_sample = std::string::npos;
    size_t last_speech_end = 0;
    size_t quiet_samples = 0;
    size_t scan_cursor = 0;

    void reset() {
        first_speech_sample = std::string::npos;
        last_speech_end = 0;
        quiet_samples = 0;
        scan_cursor = 0;
    }

    bool has_speech() const {
        return first_speech_sample != std::string::npos;
    }

    void update(const std::vector<float> &audio) {
        while (scan_cursor + frame_samples <= audio.size()) {
            double sum_sq = 0.0;
            for (size_t i = 0; i < frame_samples; ++i) {
                const float s = audio[scan_cursor + i];
                sum_sq += double(s) * double(s);
            }
            const size_t frame_end = scan_cursor + frame_samples;
            if (std::sqrt(sum_sq / double(frame_samples)) >= speech_rms_threshold) {
                if (first_speech_sample == std::string::npos) {
                    first_speech_sample = scan_cursor;
                }
                last_speech_end = frame_end;
                quiet_samples = 0;
            } else if (first_speech_sample != std::string::npos) {
                quiet_samples += frame_samples;
            }
            scan_cursor = frame_end;
        }
    }
};

struct PreviewWindow {
    const float *samples = nullptr;
    size_t count = 0;
    size_t lead_pad = 0;
    bool from_start = true;
};

class SlidingPreview {
public:
    static constexpr size_t pre_roll_samples = 160 * 16;
    static constexpr size_t min_speech_samples = 280 * 16;
    static constexpr size_t full_limit_samples = 3500 * 16;
    static constexpr size_t tail_window_samples = 3000 * 16;
    static constexpr size_t wide_tail_window_samples = 5000 * 16;
    static constexpr size_t default_interval_samples = 160 * 16;
    static constexpr size_t max_interval_samples = 1000 * 16;
    static constexpr size_t trailing_quiet_samples = 160 * 16;

    size_t last_preview_audio = 0;
    size_t last_decoded_speech_end = 0;
    bool had_trailing_preview = false;
    size_t interval_samples = default_interval_samples;
    bool enabled = true;
    bool last_from_start = true;
    bool widen_next_tail = false;
    std::string last_text;

    void reset() {
        last_preview_audio = 0;
        last_decoded_speech_end = 0;
        had_trailing_preview = false;
        interval_samples = default_interval_samples;
        enabled = true;
        last_from_start = true;
        widen_next_tail = false;
        last_text.clear();
    }

    bool should_run(const std::vector<float> &audio, const AudioTracker &tracker, bool force_first = false) const {
        if (!enabled || !tracker.has_speech()) return false;
        if (audio.size() <= tracker.first_speech_sample ||
            audio.size() - tracker.first_speech_sample < min_speech_samples) return false;
        const bool first_run = last_preview_audio == 0;
        const bool interval_elapsed = first_run || audio.size() - last_preview_audio >= interval_samples;
        if (!interval_elapsed) return false;
        if (first_run || force_first || widen_next_tail) return true;
        const bool has_new_speech = tracker.last_speech_end > last_decoded_speech_end;
        const bool needs_trailing = !had_trailing_preview && tracker.quiet_samples >= trailing_quiet_samples;
        return has_new_speech || needs_trailing;
    }

    PreviewWindow build_window(const std::vector<float> &audio, const AudioTracker &tracker, size_t segment_start = 0) const {
        const size_t pre_roll = std::min(tracker.first_speech_sample, pre_roll_samples);
        const size_t speech_window_start = std::max(segment_start, tracker.first_speech_sample - pre_roll);
        const size_t speech_span = audio.size() - speech_window_start;
        if (speech_span <= full_limit_samples) {
            const size_t lead_pad = segment_start ? 0 : pre_roll_samples - pre_roll;
            return { audio.data() + speech_window_start, speech_span, lead_pad, true };
        }
        const size_t target_tail = widen_next_tail
            ? std::min(speech_span, wide_tail_window_samples)
            : std::min(speech_span, tail_window_samples);
        const size_t win_start = audio.size() - target_tail;
        return { audio.data() + win_start, target_tail, 0, false };
    }

    void record(const std::vector<float> &audio, const AudioTracker &tracker, std::string text, bool from_start, int64_t elapsed_ms) {
        last_preview_audio = audio.size();
        last_decoded_speech_end = tracker.last_speech_end;
        had_trailing_preview = tracker.quiet_samples >= trailing_quiet_samples;
        last_text = std::move(text);
        last_from_start = from_start;
        // Leave room to drain queued audio, then speed back up after a slow decode.
        interval_samples = std::clamp(size_t(elapsed_ms) * 2 * 16, default_interval_samples, max_interval_samples);
    }
};

class LocalAgreement {
public:
    static constexpr size_t pause_flush_quiet_samples = 360 * 16;

    size_t segment_start = 0;
    size_t last_matched_audio = 0;
    size_t stable_start = 0;
    std::string stable;
    std::string prev_tail;
    std::string tentative;

    void reset() {
        segment_start = 0;
        last_matched_audio = 0;
        stable_start = 0;
        stable.clear();
        prev_tail.clear();
        tentative.clear();
    }

    LiveText current() const {
        return { stable, tentative };
    }

    LiveText update(SlidingPreview &preview, const AudioTracker &tracker, bool strip_period) {
        const bool speech_active = tracker.quiet_samples < pause_flush_quiet_samples;
        const bool widened = preview.widen_next_tail;
        preview.widen_next_tail = false;
        const auto segment = std::string_view(stable).substr(stable_start);
        const auto match = match_tentative_suffix(segment, preview.last_text, preview.last_from_start);
        const bool has_words = has_alnum(preview.last_text);
        if (!match.matched || !has_words) {
            if (!widened) {
                preview.widen_next_tail = has_words;
                return current();
            }
            // The anchor can disappear after a correction or a long pause. Resume
            // from the last displayed audio instead of searching for it forever.
            segment_start = last_matched_audio;
            preview.last_decoded_speech_end = last_matched_audio;
            stable += tentative;
            stable_start = stable.size();
            tentative.clear();
            prev_tail.clear();
            return current();
        }
        last_matched_audio = preview.last_preview_audio;

        std::string curr_tail = match.suffix;
        const auto prev_words = tokenize_words(prev_tail);
        const auto curr_words = tokenize_words(curr_tail);
        const size_t pair_min = std::min(prev_words.size(), curr_words.size());
        const size_t limit = speech_active ? (pair_min > 1 ? pair_min - 1 : 0) : pair_min;

        size_t agree = 0;
        while (agree < limit && prev_words[agree].norm == curr_words[agree].norm) {
            ++agree;
        }

        if (agree > 0) {
            const size_t cut = curr_words[agree - 1].end;
            std::string commit_piece = curr_tail.substr(0, cut);
            if (speech_active && strip_period && agree == curr_words.size()) {
                commit_piece = strip_speculative_period(std::move(commit_piece));
            }
            append_text_piece(stable, commit_piece);
            curr_tail = curr_tail.substr(cut);
        }

        prev_tail = curr_tail;
        std::string shown = (speech_active && strip_period)
            ? strip_speculative_period(curr_tail)
            : curr_tail;
        if (!has_alnum(shown)) {
            shown.clear();
        } else if (!stable.empty() && !is_ascii_space(static_cast<unsigned char>(shown.front())) &&
                   is_ascii_alnum(static_cast<unsigned char>(shown.front()))) {
            shown.insert(shown.begin(), ' ');
        }
        tentative = std::move(shown);
        return current();
    }
};

}
