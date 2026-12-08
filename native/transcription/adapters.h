#pragma once

#include "live_preview.h"
#include <transcribe.h>
#include <transcribe/parakeet.h>
#include <algorithm>
#include <chrono>
#include <cstring>
#include <memory>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace solus_voice {

using Model = std::unique_ptr<transcribe_model, decltype(&transcribe_model_free)>;
using Session = std::unique_ptr<transcribe_session, decltype(&transcribe_session_free)>;

inline void check_status(transcribe_status status) {
    if (status != TRANSCRIBE_OK) throw std::runtime_error(transcribe_status_string(status));
}

struct ModelProfile {
    static constexpr size_t parakeet_min_offline_samples = 1280 * 16;
    static constexpr size_t default_min_offline_samples = 320;

    size_t min_offline_samples = default_min_offline_samples;
    bool accepts_parakeet_stream_ext = false;
    bool reset_session_after_run = false;
    bool strip_tentative_period = true;
};

class OfflineRunner {
    transcribe_model *model;
    ModelProfile profile;
    std::vector<float> pcm_scratch;
    std::vector<const char *> vocabulary_pointers;

public:
    OfflineRunner(transcribe_model *m, ModelProfile p) : model(m), profile(p) {}

    const ModelProfile &model_profile() const { return profile; }

    transcribe_run_params run_params(const std::vector<std::string> &vocabulary) {
        transcribe_run_params params;
        transcribe_run_params_init(&params);
        params.timestamps = TRANSCRIBE_TIMESTAMPS_NONE;
        vocabulary_pointers.clear();
        if (transcribe_model_supports(model, TRANSCRIBE_FEATURE_VOCABULARY)) {
            for (const auto &term : vocabulary) vocabulary_pointers.push_back(term.c_str());
            params.vocabulary = vocabulary_pointers.data();
            params.n_vocabulary = int32_t(vocabulary_pointers.size());
        }
        return params;
    }

    transcribe_session_params session_params(bool *out_gpu = nullptr) const {
        transcribe_session_params options;
        transcribe_session_params_init(&options);
        options.n_threads = std::min(4, std::max(1, int(std::thread::hardware_concurrency()) - 2));
        transcribe_device_info device;
        transcribe_device_info_init(&device);
        const bool gpu = transcribe_device_get_info(transcribe_model_device(model), &device) == TRANSCRIBE_OK &&
            (device.device_type == TRANSCRIBE_DEVICE_TYPE_GPU || device.device_type == TRANSCRIBE_DEVICE_TYPE_IGPU);
        if (gpu) options.n_threads = 1;
        if (out_gpu) *out_gpu = gpu;
        return options;
    }

    Session create_session() const {
        transcribe_session *created = nullptr;
        auto options = session_params();
        check_status(transcribe_session_init(model, &options, &created));
        return Session(created, transcribe_session_free);
    }

    transcribe_status run(transcribe_session *target, const float *samples, size_t count,
                          const std::vector<std::string> &vocabulary, size_t lead_pad = 0) {
        auto options = run_params(vocabulary);
        if (lead_pad == 0 && count >= profile.min_offline_samples) {
            return transcribe_run(target, samples, int(count), &options);
        }
        const size_t total = std::max(lead_pad + count, profile.min_offline_samples);
        pcm_scratch.assign(total, 0.0f);
        if (count > 0) std::memcpy(pcm_scratch.data() + lead_pad, samples, count * sizeof(float));
        return transcribe_run(target, pcm_scratch.data(), int(pcm_scratch.size()), &options);
    }

    void release_scratch() {
        std::vector<float>().swap(pcm_scratch);
        vocabulary_pointers.clear();
    }
};

class LiveAdapter {
public:
    virtual ~LiveAdapter() = default;
    virtual void begin(const std::vector<std::string> &vocabulary) = 0;
    virtual LiveText feed(const float *samples, size_t count, const std::vector<float> &audio, const AudioTracker &tracker) = 0;
    virtual std::string finish(const std::vector<float> &audio) = 0;
    virtual void reset(bool drop_sessions) = 0;
};

class NativeStreamAdapter final : public LiveAdapter {
    static constexpr int32_t stream_chunk_ms = 160;
    static constexpr int32_t stream_right_ms = 160;

    OfflineRunner &runner;
    Session &primary_session;
    Session preview_session{nullptr, transcribe_session_free};
    SlidingPreview preview;
    std::vector<std::string> vocabulary;
    int64_t last_committed_ms = 0;
    bool stream_active = false;

    transcribe_status start_stream() {
        transcribe_stream_params params;
        transcribe_stream_params_init(&params);
        transcribe_parakeet_buffered_stream_ext buffered;
        transcribe_parakeet_buffered_stream_ext_init(&buffered);
        if (runner.model_profile().accepts_parakeet_stream_ext) {
            buffered.chunk_ms = stream_chunk_ms;
            buffered.right_ms = stream_right_ms;
            params.family = &buffered.ext;
        }
        auto options = runner.run_params(vocabulary);
        return transcribe_stream_begin(primary_session.get(), &options, &params);
    }

    void maybe_update_preview(bool stream_emitted, const std::string &committed_text,
                              const std::vector<float> &audio, const AudioTracker &tracker) {
        const bool need_first_text = committed_text.empty() && preview.last_text.empty();
        if (stream_emitted && !need_first_text) return;
        if (!preview.should_run(audio, tracker, need_first_text)) return;

        if (!preview_session) {
            try {
                preview_session = runner.create_session();
            } catch (...) {
                preview.enabled = false;
                return;
            }
        }

        const auto win = preview.build_window(audio, tracker);
        const auto started = std::chrono::steady_clock::now();
        const auto status = runner.run(preview_session.get(), win.samples, win.count, vocabulary, win.lead_pad);
        const auto elapsed_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - started).count();
        if (status != TRANSCRIBE_OK) {
            preview.enabled = false;
            preview.last_text.clear();
            return;
        }
        preview.record(audio, tracker, trim_ascii(transcribe_full_text(preview_session.get())), win.from_start, elapsed_ms);
    }

public:
    NativeStreamAdapter(OfflineRunner &r, Session &s) : runner(r), primary_session(s) {}

    void begin(const std::vector<std::string> &terms) override {
        vocabulary = terms;
        last_committed_ms = 0;
        preview.reset();
        if (!primary_session) primary_session = runner.create_session();
        stream_active = start_stream() == TRANSCRIBE_OK;
    }

    LiveText feed(const float *samples, size_t count, const std::vector<float> &audio, const AudioTracker &tracker) override {
        if (!stream_active) return {};
        transcribe_stream_update update;
        transcribe_stream_update_init(&update);
        if (transcribe_stream_feed(primary_session.get(), samples, int(count), &update) != TRANSCRIBE_OK) {
            stream_active = false;
            return {};
        }
        const bool stream_emitted = update.audio_committed_ms != last_committed_ms;
        last_committed_ms = update.audio_committed_ms;
        transcribe_stream_text text;
        transcribe_stream_text_init(&text);
        if (transcribe_stream_get_text(primary_session.get(), &text) != TRANSCRIBE_OK) return {};
        const std::string stable = text.committed_text ? text.committed_text : "";
        std::string tentative = text.tentative_text ? text.tentative_text : "";
        if (tentative.empty()) {
            maybe_update_preview(stream_emitted, stable, audio, tracker);
            tentative = tentative_suffix(stable, preview.last_text, preview.last_from_start);
        }
        return { stable, tentative };
    }

    std::string finish(const std::vector<float> &audio) override {
        const bool completed = stream_active && transcribe_stream_finalize(primary_session.get(), nullptr) == TRANSCRIBE_OK;
        std::string text = completed ? transcribe_full_text(primary_session.get()) : "";
        if (text.empty() && !audio.empty()) {
            primary_session = runner.create_session();
            check_status(runner.run(primary_session.get(), audio.data(), audio.size(), vocabulary));
            text = transcribe_full_text(primary_session.get());
        }
        return text;
    }

    void reset(bool drop_sessions) override {
        if (drop_sessions) {
            primary_session.reset();
            preview_session.reset();
        }
        vocabulary.clear();
        last_committed_ms = 0;
        stream_active = false;
        preview.reset();
    }
};

class OfflinePreviewAdapter final : public LiveAdapter {
    OfflineRunner &runner;
    Session &primary_session;
    SlidingPreview preview;
    LocalAgreement agreement;
    std::vector<std::string> vocabulary;

public:
    OfflinePreviewAdapter(OfflineRunner &r, Session &s) : runner(r), primary_session(s) {}

    void begin(const std::vector<std::string> &terms) override {
        vocabulary = terms;
        preview.reset();
        agreement.reset();
        if (!primary_session) primary_session = runner.create_session();
    }

    LiveText feed(const float *, size_t, const std::vector<float> &audio, const AudioTracker &tracker) override {
        if (!preview.should_run(audio, tracker)) return agreement.current();
        const auto win = preview.build_window(audio, tracker);
        const auto started = std::chrono::steady_clock::now();
        const auto status = runner.run(primary_session.get(), win.samples, win.count, vocabulary, win.lead_pad);
        const auto elapsed_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - started).count();
        if (status != TRANSCRIBE_OK) {
            preview.enabled = false;
            return agreement.current();
        }
        const std::string decoded = trim_ascii(transcribe_full_text(primary_session.get()));
        preview.record(audio, tracker, decoded, win.from_start, elapsed_ms);
        bool request_wider = false;
        auto result = agreement.update(
            preview.last_text,
            preview.last_from_start,
            tracker,
            runner.model_profile().strip_tentative_period,
            &request_wider);
        if (request_wider) preview.widen_next_tail = true;
        return result;
    }

    std::string finish(const std::vector<float> &audio) override {
        if (audio.empty()) return "";
        if (!primary_session) primary_session = runner.create_session();
        check_status(runner.run(primary_session.get(), audio.data(), audio.size(), vocabulary));
        return transcribe_full_text(primary_session.get());
    }

    void reset(bool drop_sessions) override {
        if (drop_sessions) primary_session.reset();
        vocabulary.clear();
        preview.reset();
        agreement.reset();
    }
};

}
