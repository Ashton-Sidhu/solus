#include "adapters.h"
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

using namespace solus_voice;

constexpr uint32_t max_samples = 16000 * 60 * 60;
enum Operation : uint32_t { warm, begin, feed, finish, cancel, batch, vocabulary_begin, vocabulary_batch };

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

class Transcriber {
    const char *path;
    Model model{nullptr, transcribe_model_free};
    Session session{nullptr, transcribe_session_free};
    std::unique_ptr<OfflineRunner> runner;
    std::unique_ptr<LiveAdapter> adapter;
    std::vector<float> audio;
    AudioTracker tracker;
    bool recording = false;

    bool probe_native_stream(bool accepts_parakeet_ext) {
        transcribe_stream_params params;
        transcribe_stream_params_init(&params);
        transcribe_parakeet_buffered_stream_ext buffered;
        transcribe_parakeet_buffered_stream_ext_init(&buffered);
        if (accepts_parakeet_ext) {
            buffered.chunk_ms = 160;
            buffered.right_ms = 160;
            params.family = &buffered.ext;
        }
        auto options = runner->run_params({});
        if (transcribe_stream_begin(session.get(), &options, &params) != TRANSCRIBE_OK) return false;
        const std::vector<float> silence(size_t(160 + 160 + 80) * 16, 0.0f);
        return transcribe_stream_feed(session.get(), silence.data(), int(silence.size()), nullptr) == TRANSCRIBE_OK
            && transcribe_stream_finalize(session.get(), nullptr) == TRANSCRIBE_OK;
    }

    void prepare() {
        if (!model) {
            check_status(transcribe_init_backends_default());
            transcribe_model *loaded = nullptr;
            auto status = transcribe_model_load_file(path, nullptr, &loaded);
            if (status != TRANSCRIBE_OK) {
                transcribe_model_load_params options;
                transcribe_model_load_params_init(&options);
                options.backend = TRANSCRIBE_BACKEND_CPU;
                check_status(transcribe_model_load_file(path, &options, &loaded));
            }
            model.reset(loaded);
        }
        if (!runner) {
            const bool parakeet_ext = transcribe_model_accepts_ext_kind(
                model.get(), TRANSCRIBE_EXT_SLOT_STREAM, TRANSCRIBE_EXT_KIND_PARAKEET_BUFFERED_STREAM);
            ModelProfile profile;
            profile.accepts_parakeet_stream_ext = parakeet_ext;
            profile.min_offline_samples = parakeet_ext
                ? ModelProfile::parakeet_min_offline_samples
                : ModelProfile::default_min_offline_samples;
            runner = std::make_unique<OfflineRunner>(model.get(), profile);

            bool gpu = false;
            auto options = runner->session_params(&gpu);
            transcribe_session *created = nullptr;
            check_status(transcribe_session_init(model.get(), &options, &created));
            session.reset(created);

            bool stream_available = false;
            if (gpu) {
                stream_available = probe_native_stream(parakeet_ext);
                if (stream_available) {
                    session = runner->create_session();
                } else {
                    const std::vector<float> silence(ModelProfile::default_min_offline_samples * 4, 0.0f);
                    runner->run(session.get(), silence.data(), silence.size(), {});
                }
            }

            profile.reset_session_after_run = stream_available;
            profile.strip_tentative_period = !stream_available;
            runner = std::make_unique<OfflineRunner>(model.get(), profile);
            if (stream_available) {
                adapter = std::make_unique<NativeStreamAdapter>(*runner, session);
            } else {
                adapter = std::make_unique<OfflinePreviewAdapter>(*runner, session);
            }
        }
        if (!session) session = runner->create_session();
    }

    void clear(bool drop_sessions) {
        if (adapter) adapter->reset(drop_sessions);
        else if (drop_sessions) session.reset();
        if (runner) runner->release_scratch();
        std::vector<float>().swap(audio);
        tracker.reset();
        recording = false;
    }

public:
    explicit Transcriber(const char *model_path) : path(model_path) {}

    void run(uint32_t operation, uint32_t id, const std::vector<float> &samples, const std::vector<std::string> &terms) {
        try {
            if (operation == cancel) { clear(true); reply(id); return; }
            prepare();
            const bool reset_after = runner->model_profile().reset_session_after_run;
            if (operation == warm) { reply(id); return; }
            if (operation == begin) {
                if (recording || !audio.empty()) {
                    clear(reset_after);
                    prepare();
                }
                tracker.reset();
                recording = true;
                adapter->begin(terms);
                reply(id);
                return;
            }
            if (operation == batch) {
                if (recording) throw std::runtime_error("Voice recording is in progress");
                check_status(runner->run(session.get(), samples.data(), samples.size(), terms));
                reply(id, nullptr, transcribe_full_text(session.get()));
                clear(reset_after);
                return;
            }
            if (!recording) throw std::runtime_error("Voice stream is no longer active");
            if (operation == feed) {
                if (samples.size() > max_samples - audio.size())
                    throw std::runtime_error("Voice recording exceeds the 60 minute limit");
                audio.insert(audio.end(), samples.begin(), samples.end());
                tracker.update(audio);
                const auto live = adapter->feed(samples.data(), samples.size(), audio, tracker);
                reply(id, nullptr, nullptr, live.stable.c_str(), live.tentative.c_str());
                return;
            }
            if (operation != finish) throw std::runtime_error("Unknown transcription operation");
            const std::string text = adapter->finish(audio);
            reply(id, nullptr, text.c_str());
            clear(reset_after);
        } catch (const std::exception &error) {
            clear(true);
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
