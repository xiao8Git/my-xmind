// Runs in an isolated helper. Only the parent decodes media. Input is 16 kHz
// mono float PCM and a fixed, bundled model. No network or external tools.
#include <whisper.h>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <string>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

int main(int argc, char **argv) {
  if (argc != 4) return 2;
  const std::string lang = argv[3];
  if (lang != "auto" && whisper_lang_id(lang.c_str()) < 0) return 2;
  std::vector<float> samples;
#ifdef _WIN32
  // The desktop process pipes PCM. No recording or user path is put on disk.
  if (std::strcmp(argv[2], "-")) return 2;
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
  float input[8192];
  while (const size_t count=std::fread(input,sizeof(float),8192,stdin)) {
    if (samples.size()+count > 1801ULL*WHISPER_SAMPLE_RATE) return 3;
    samples.insert(samples.end(),input,input+count);
  }
  if (std::ferror(stdin) || samples.size()<WHISPER_SAMPLE_RATE/2) return 3;
#else
  std::ifstream audio(argv[2], std::ios::binary | std::ios::ate);
  const std::streamoff bytes = audio.tellg();
  if (bytes < WHISPER_SAMPLE_RATE * 2 || bytes % sizeof(float) ||
      bytes > 1801LL * WHISPER_SAMPLE_RATE * sizeof(float)) return 3;
  audio.seekg(0);
  samples.resize(static_cast<size_t>(bytes)/sizeof(float));
  if (!audio.read(reinterpret_cast<char *>(samples.data()),bytes)) return 3;
#endif
  double energy=0;
  for (float &sample : samples) {
    if (!std::isfinite(sample)) sample=0;
    energy+=sample*sample;
  }
  if (energy/samples.size()<1e-9) return 4;

  auto settings=whisper_context_default_params();
  settings.use_gpu=false;
  auto *model=whisper_init_from_file_with_params(argv[1],settings);
  if (!model) return 5;
  auto options=whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
  options.n_threads=4;
  options.no_context=true;
  options.translate=false;
  options.print_progress=false;
  options.print_realtime=false;
  options.print_timestamps=false;
  options.print_special=false;
  options.language=lang.c_str();
  options.suppress_blank=true;
  options.greedy.best_of=1;
  if (lang=="zh") options.initial_prompt="以下是简体中文普通话的录音。";
  if (whisper_full(model,options,samples.data(),static_cast<int>(samples.size()))) {
    whisper_free(model);
    return 6;
  }
  const int count=whisper_full_n_segments(model);
  for(int i=0;i<count;i++){
    const char *text=whisper_full_get_segment_text(model,i);
    if (text && *text) {
      const auto start=static_cast<long long>(whisper_full_get_segment_t0(model,i));
      const auto end=static_cast<long long>(whisper_full_get_segment_t1(model,i));
      std::string value(text);
      for (char &c : value) if (c=='\n' || c=='\r' || c=='\t') c=' ';
      std::printf("%lld\t%lld\t%s\n",start,end,value.c_str());
    }
  }
  whisper_free(model);
  return count==0?4:0;
}
