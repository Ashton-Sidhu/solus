#include <transcribe.h>
#include <transcribe/parakeet.h>
#include <algorithm>
#include <cctype>
#include <chrono>
#include <thread>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

namespace {
constexpr uint32_t max_samples = 16000 * 60 * 60;
enum Operation : uint32_t { warm, begin, feed, finish, cancel, batch, vocabulary_begin, vocabulary_batch };
using Model = std::unique_ptr<transcribe_model, decltype(&transcribe_model_free)>;
using Session = std::unique_ptr<transcribe_session, decltype(&transcribe_session_free)>;

// Output is JSON lines; input is a 12-byte LE header (operation, id, sample
// count), followed by count little-endian float32 samples. Operations 6/7
// first carry a term count, then each UTF-8 term as byte length + bytes.
// No audio or vocabulary in logs.
std::string quoted(const char *value) {
    std::string out = "\"";
    for (const unsigned char c : std::string(value ? value : "")) {
        if (c == '"' || c == '\\') { out += '\\'; out += c; }
        else if (c < 32) {
            char escape[7];
            std::snprintf(escape, sizeof(escape), "\\u%04x", c);
            out += escape;
        } else out += c;
    }
    return out + '"';
}

void reply(uint32_t id, const char *error = nullptr, const char *text = nullptr,
           const char *stable = "", const char *tentative = "") {
    std::cout << "{\"id\":" << id << ",\"error\":" << (error ? quoted(error) : "null")
              << ",\"transcript\":" << (text ? quoted(text) : "null")
              << ",\"stable\":" << quoted(stable)
              << ",\"tentative\":" << quoted(tentative) << "}\n" << std::flush;
}

uint32_t word(const unsigned char *bytes) {
    return uint32_t(bytes[0]) | uint32_t(bytes[1]) << 8 |
           uint32_t(bytes[2]) << 16 | uint32_t(bytes[3]) << 24;
}

void check(transcribe_status status) {
    if (status != TRANSCRIBE_OK) throw std::runtime_error(transcribe_status_string(status));
}

bool is_ascii_alnum(unsigned char c) { return std::isalnum(c) != 0; }
bool is_ascii_space(unsigned char c) { return std::isspace(c) != 0; }

std::string trim_ascii(const char *raw) {
    if (!raw) return "";
    std::string text(raw);
    size_t start = 0;
    while (start < text.size() && is_ascii_space(static_cast<unsigned char>(text[start]))) ++start;
    size_t end = text.size();
    while (end > start && is_ascii_space(static_cast<unsigned char>(text[end - 1]))) --end;
    return text.substr(start, end - start);
}

bool has_alnum(const std::string &text) {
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

std::vector<WordSpan> tokenize_words(const std::string &text) {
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

size_t advance_alnum_chars(const std::string &text, size_t start, size_t end, size_t count) {
    size_t seen = 0;
    for (size_t k = start; k < end; ++k) {
        if (is_ascii_alnum(static_cast<unsigned char>(text[k]))) {
            if (++seen == count) return k + 1;
        }
    }
    return end;
}

// Compute the tentative suffix of `preview` that extends `committed` without
// duplicating already-committed words or flickering across partial subwords.
std::string tentative_suffix(const std::string &committed, const std::string &preview, bool preview_from_start) {
    if (preview.empty() || !has_alnum(preview)) return "";
    if (committed.empty()) return preview;

    const auto c_words = tokenize_words(committed);
    const auto p_words = tokenize_words(preview);
    if (c_words.empty()) return preview;
    if (p_words.empty()) return "";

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
    if (best_pos == std::string::npos || best_pos >= preview.size()) return "";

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
    if (pos >= preview.size()) return "";
    std::string suffix = preview.substr(pos);
    if (!has_alnum(suffix)) return "";
    return suffix;
}

class Transcriber {
    const char *path;
    Model model{nullptr, transcribe_model_free};
    Session session{nullptr, transcribe_session_free};
    Session preview_session{nullptr, transcribe_session_free};
    std::vector<float> audio;
    std::vector<float> preview_pcm;
    std::vector<std::string> vocabulary;
    std::vector<const char *> vocabulary_pointers;

    transcribe_run_params run_params() {
        transcribe_run_params params;
        transcribe_run_params_init(&params);
        vocabulary_pointers.clear();
        if (transcribe_model_supports(model.get(), TRANSCRIBE_FEATURE_VOCABULARY)) {
            for (const auto &term : vocabulary) vocabulary_pointers.push_back(term.c_str());
            params.vocabulary = vocabulary_pointers.data();
            params.n_vocabulary = int32_t(vocabulary_pointers.size());
        }
        return params;
    }

    transcribe_session_params session_params(bool *out_gpu = nullptr) const {
        transcribe_session_params options;
        transcribe_session_params_init(&options);
        // Keep the existing desktop CPU budget: leave capacity for input
        // and rendering while the encoder runs. GPU decoding uses one.
        options.n_threads = std::min(4, std::max(1, int(std::thread::hardware_concurrency()) - 2));
        transcribe_device_info device;
        transcribe_device_info_init(&device);
        const bool gpu = transcribe_device_get_info(transcribe_model_device(model.get()), &device) == TRANSCRIBE_OK &&
            (device.device_type == TRANSCRIBE_DEVICE_TYPE_GPU || device.device_type == TRANSCRIBE_DEVICE_TYPE_IGPU);
        if (gpu) options.n_threads = 1;
        if (out_gpu) *out_gpu = gpu;
        return options;
    }

    bool recording = false;
    bool streaming = false;
    bool probed = false;
    bool stream_available = false;

    static constexpr int32_t stream_chunk_ms = 160;
    static constexpr int32_t stream_right_ms = 160;
    static constexpr float speech_rms_threshold = 0.003f;
    static constexpr size_t onset_frame_samples = 320;
    static constexpr size_t preview_pre_roll_samples = 160 * 16;
    static constexpr size_t preview_min_speech_samples = 320 * 16;
    static constexpr size_t preview_full_limit_samples = 3000 * 16;
    static constexpr size_t preview_tail_window_samples = 2500 * 16;
    static constexpr size_t preview_default_interval_samples = 160 * 16;
    static constexpr size_t preview_max_interval_samples = 480 * 16;
    static constexpr int64_t preview_slow_ms = 120;
    static constexpr int64_t preview_disable_ms = 250;

    size_t first_speech_sample = std::string::npos;
    size_t onset_scan_cursor = 0;
    int64_t last_committed_ms = 0;
    size_t last_preview_samples = 0;
    size_t preview_interval_samples = preview_default_interval_samples;
    bool preview_enabled = true;
    bool last_preview_from_start = true;
    std::string last_preview_text;

    void reset_preview_state() {
        first_speech_sample = std::string::npos;
        onset_scan_cursor = 0;
        last_committed_ms = 0;
        last_preview_samples = 0;
        preview_interval_samples = preview_default_interval_samples;
        preview_enabled = true;
        last_preview_from_start = true;
        last_preview_text.clear();
    }

    void scan_speech_onset() {
        if (first_speech_sample != std::string::npos) return;
        while (onset_scan_cursor + onset_frame_samples <= audio.size()) {
            double sum_sq = 0.0;
            for (size_t i = 0; i < onset_frame_samples; ++i) {
                const float s = audio[onset_scan_cursor + i];
                sum_sq += double(s) * double(s);
            }
            if (std::sqrt(sum_sq / double(onset_frame_samples)) >= speech_rms_threshold) {
                first_speech_sample = onset_scan_cursor;
                return;
            }
            onset_scan_cursor += onset_frame_samples;
        }
    }

    // Run a short bidirectional offline preview on a secondary session so the
    // first words appear ~350 ms after speech onset instead of waiting ~1 s for
    // the buffered RNN-T stream to commit. Never alters the authoritative stream.
    void maybe_update_preview(bool stream_emitted, const std::string &committed_text) {
        if (!streaming || !preview_enabled || first_speech_sample == std::string::npos) return;
        const size_t speech_samples = audio.size() - first_speech_sample;
        if (speech_samples < preview_min_speech_samples) return;

        const bool need_first_text = committed_text.empty() && last_preview_text.empty();
        const bool interval_elapsed = last_preview_samples == 0 ||
            audio.size() - last_preview_samples >= preview_interval_samples;
        if (!interval_elapsed) return;
        if (stream_emitted && !need_first_text) return;

        if (!preview_session) {
            transcribe_session *created = nullptr;
            auto options = session_params();
            if (transcribe_session_init(model.get(), &options, &created) != TRANSCRIBE_OK) {
                preview_enabled = false;
                return;
            }
            preview_session.reset(created);
        }

        const size_t speech_window_start = first_speech_sample > preview_pre_roll_samples
            ? first_speech_sample - preview_pre_roll_samples
            : 0;
        const float *pcm_ptr = nullptr;
        size_t pcm_count = 0;
        bool from_start = true;
        if (audio.size() - speech_window_start <= preview_full_limit_samples) {
            from_start = true;
            if (first_speech_sample < preview_pre_roll_samples) {
                const size_t pad = preview_pre_roll_samples - first_speech_sample;
                preview_pcm.assign(pad, 0.0f);
                preview_pcm.insert(preview_pcm.end(), audio.begin(), audio.end());
                pcm_ptr = preview_pcm.data();
                pcm_count = preview_pcm.size();
            } else {
                pcm_ptr = audio.data() + speech_window_start;
                pcm_count = audio.size() - speech_window_start;
            }
        } else {
            from_start = false;
            const size_t win_start = audio.size() - preview_tail_window_samples;
            pcm_ptr = audio.data() + win_start;
            pcm_count = preview_tail_window_samples;
        }

        auto options = run_params();
        const auto started = std::chrono::steady_clock::now();
        const auto status = transcribe_run(preview_session.get(), pcm_ptr, int(pcm_count), &options);
        const auto elapsed_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - started).count();
        last_preview_samples = audio.size();
        if (status != TRANSCRIBE_OK) {
            preview_enabled = false;
            last_preview_text.clear();
            return;
        }
        last_preview_text = trim_ascii(transcribe_full_text(preview_session.get()));
        last_preview_from_start = from_start;
        if (elapsed_ms > preview_disable_ms) {
            preview_enabled = false;
        } else if (elapsed_ms > preview_slow_ms) {
            preview_interval_samples = std::min(preview_max_interval_samples, preview_interval_samples * 2);
        }
    }

    transcribe_status start_stream() {
        transcribe_stream_params params;
        transcribe_stream_params_init(&params);
        transcribe_parakeet_buffered_stream_ext buffered;
        transcribe_parakeet_buffered_stream_ext_init(&buffered);
        // Use a low-latency window from the model's trained menu (320 ms lookahead,
        // 1.64% WER vs 1.60% offline) while retaining the 5.6 s left context.
        if (transcribe_model_accepts_ext_kind(model.get(), TRANSCRIBE_EXT_SLOT_STREAM,
                                              TRANSCRIBE_EXT_KIND_PARAKEET_BUFFERED_STREAM)) {
            buffered.chunk_ms = stream_chunk_ms;
            buffered.right_ms = stream_right_ms;
            params.family = &buffered.ext;
        }
        auto options = run_params();
        return transcribe_stream_begin(session.get(), &options, &params);
    }

    void prepare() {
        if (!model) {
            check(transcribe_init_backends_default());
            transcribe_model *loaded = nullptr;
            auto status = transcribe_model_load_file(path, nullptr, &loaded);
            if (status != TRANSCRIBE_OK) {
                transcribe_model_load_params options;
                transcribe_model_load_params_init(&options);
                options.backend = TRANSCRIBE_BACKEND_CPU;
                check(transcribe_model_load_file(path, &options, &loaded));
            }
            model.reset(loaded);
        }
        if (!session) {
            transcribe_session *created = nullptr;
            bool gpu = false;
            auto options = session_params(&gpu);
            check(transcribe_session_init(model.get(), &options, &created));
            session.reset(created);
            if (!probed) {
                probed = true;
                if (gpu) {
                    if (start_stream() == TRANSCRIBE_OK) {
                        // Feed one chunk + right context plus one extra frame so the probe
                        // exercises one real buffered emit and finalize without running
                        // dozens of redundant encoder passes at cold start.
                        const size_t probe_samples = size_t(stream_chunk_ms + stream_right_ms + 80) * 16;
                        const std::vector<float> silence(probe_samples, 0.0f);
                        stream_available = transcribe_stream_feed(session.get(), silence.data(), int(silence.size()), nullptr) == TRANSCRIBE_OK
                            && transcribe_stream_finalize(session.get(), nullptr) == TRANSCRIBE_OK;
                    }
                    session.reset();
                    created = nullptr;
                    check(transcribe_session_init(model.get(), &options, &created));
                    session.reset(created);
                }
            }
        }
    }

    void clear() {
        session.reset(); // Release stream audio and scratch; retain only weights.
        preview_session.reset();
        std::vector<float>().swap(audio);
        std::vector<float>().swap(preview_pcm);
        vocabulary.clear();
        vocabulary_pointers.clear();
        recording = streaming = false;
        reset_preview_state();
    }

public:
    explicit Transcriber(const char *model_path) : path(model_path) {}

    void run(uint32_t operation, uint32_t id, const std::vector<float> &samples, const std::vector<std::string> &terms) {
        try {
            if (operation == cancel) { clear(); reply(id); return; }
            prepare();
            if (operation == warm) { reply(id); return; }
            if (operation == begin) {
                if (recording || !audio.empty()) {
                    clear();
                    prepare();
                }
                reset_preview_state();
                vocabulary = terms;
                recording = true;
                // A model/device that cannot stream still records every sample.
                streaming = stream_available && start_stream() == TRANSCRIBE_OK;
                reply(id);
                return;
            }
            if (operation == batch) {
                if (recording) throw std::runtime_error("Voice recording is in progress");
                vocabulary = terms;
                auto options = run_params();
                check(transcribe_run(session.get(), samples.data(), int(samples.size()), &options));
                reply(id, nullptr, transcribe_full_text(session.get()));
                clear();
                return;
            }
            if (!recording) throw std::runtime_error("Voice stream is no longer active");
            if (operation == feed) {
                if (samples.size() > max_samples - audio.size())
                    throw std::runtime_error("Voice recording exceeds the 60 minute limit");
                audio.insert(audio.end(), samples.begin(), samples.end());
                scan_speech_onset();
                transcribe_stream_update update;
                transcribe_stream_update_init(&update);
                if (streaming && transcribe_stream_feed(session.get(), samples.data(), int(samples.size()), &update) != TRANSCRIBE_OK)
                    streaming = false;
                const bool stream_emitted = streaming && update.audio_committed_ms != last_committed_ms;
                if (streaming) last_committed_ms = update.audio_committed_ms;
                transcribe_stream_text text;
                transcribe_stream_text_init(&text);
                if (streaming && transcribe_stream_get_text(session.get(), &text) == TRANSCRIBE_OK) {
                    const std::string stable = text.committed_text ? text.committed_text : "";
                    std::string tentative = text.tentative_text ? text.tentative_text : "";
                    if (tentative.empty()) {
                        maybe_update_preview(stream_emitted, stable);
                        tentative = tentative_suffix(stable, last_preview_text, last_preview_from_start);
                    }
                    reply(id, nullptr, nullptr, stable.c_str(), tentative.c_str());
                } else reply(id);
                return;
            }
            if (operation != finish) throw std::runtime_error("Unknown transcription operation");
            bool completed = streaming && transcribe_stream_finalize(session.get(), nullptr) == TRANSCRIBE_OK;
            std::string text = completed ? transcribe_full_text(session.get()) : "";
            if (text.empty() && !audio.empty()) {
                session.reset();
                prepare();
                auto options = run_params();
                check(transcribe_run(session.get(), audio.data(), int(audio.size()), &options));
                text = transcribe_full_text(session.get());
            }
            reply(id, nullptr, text.c_str());
            clear();
        } catch (const std::exception &error) {
            clear();
            reply(id, error.what());
        }
    }
};
}

int main(int argc, char **argv) {
    if (argc == 2 && std::strcmp(argv[1], "--probe") == 0) {
        if (transcribe_init_backends_default() != TRANSCRIBE_OK || !transcribe_backend_available(TRANSCRIBE_BACKEND_CPU)) return 1;
        std::cout << "solus-transcription/2 transcribe.cpp/" << transcribe_version() << " cpu-ready\n";
        return 0;
    }
    if (argc == 2 && std::strcmp(argv[1], "--version") == 0) {
        std::cout << "solus-transcription/2 transcribe.cpp/" << transcribe_version() << '\n';
        return 0;
    }
    if (argc != 2) { std::cerr << "Usage: solus-transcription MODEL.gguf\n"; return 2; }
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
#endif
    Transcriber transcriber(argv[1]);
    unsigned char header[12];
    while (std::cin.read(reinterpret_cast<char *>(header), sizeof(header))) {
        auto operation = word(header);
        const auto id = word(header + 4), count = word(header + 8);
        std::vector<std::string> terms;
        if (operation == vocabulary_begin || operation == vocabulary_batch) {
            unsigned char value[4];
            if (!std::cin.read(reinterpret_cast<char *>(value), 4)) return 2;
            const auto term_count = word(value);
            if (term_count > 100) return 2;
            for (uint32_t i = 0; i < term_count; ++i) {
                if (!std::cin.read(reinterpret_cast<char *>(value), 4)) return 2;
                const auto length = word(value);
                if (length == 0 || length > 320) return 2;
                std::string term(length, '\0');
                if (!std::cin.read(term.data(), length) || term.find('\0') != std::string::npos) return 2;
                terms.push_back(std::move(term));
            }
            operation = operation == vocabulary_begin ? begin : batch;
        }
        if (operation > batch || count > max_samples ||
            (operation != feed && operation != batch && count != 0) ||
            ((operation == feed || operation == batch) && count == 0)) return 2;
        std::vector<unsigned char> bytes(size_t(count) * 4);
        if (count && !std::cin.read(reinterpret_cast<char *>(bytes.data()), bytes.size())) return 2;
        std::vector<float> samples(count);
        for (uint32_t i = 0; i < count; ++i) {
            const auto bits = word(bytes.data() + i * 4);
            std::memcpy(&samples[i], &bits, 4);
            if (!std::isfinite(samples[i])) return 2;
        }
        transcriber.run(operation, id, samples, terms);
    }
    return std::cin.gcount() == 0 ? 0 : 2;
}
