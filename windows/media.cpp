// Uses installed Windows language resources. Reads only standard input and
// sends either UTF-8 OCR text or a WAV stream back to the app.
#include <winrt/base.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Media.Ocr.h>
#include <winrt/Windows.Media.SpeechSynthesis.h>
#include <winrt/Windows.Storage.Streams.h>
#include <winrt/Windows.Globalization.h>
#include <cstdio>
#include <fcntl.h>
#include <io.h>
#include <string>
#include <vector>
#include <algorithm>
#include <cmath>
using namespace winrt;
using namespace Windows::Storage::Streams;
using namespace Windows::Graphics::Imaging;
using namespace Windows::Media::Ocr;
using namespace Windows::Media::SpeechSynthesis;

static int recognize(const std::vector<uint8_t>& input) {
  InMemoryRandomAccessStream data;
  DataWriter writer(data.GetOutputStreamAt(0));
  writer.WriteBytes(input);
  writer.StoreAsync().get();
  writer.DetachStream();
  data.Seek(0);
  auto decoder=BitmapDecoder::CreateAsync(data).get();
  double longest=(std::max)(decoder.PixelWidth(),decoder.PixelHeight());
  if (longest<1 || longest>30000) return 2;
  const double scale=(std::min)(1.0,(std::min)(3200u,OcrEngine::MaxImageDimension())/longest);
  BitmapTransform transform;
  transform.ScaledWidth((std::max)(1u,static_cast<uint32_t>(decoder.PixelWidth()*scale)));
  transform.ScaledHeight((std::max)(1u,static_cast<uint32_t>(decoder.PixelHeight()*scale)));
  auto bitmap=decoder.GetSoftwareBitmapAsync(BitmapPixelFormat::Bgra8,BitmapAlphaMode::Premultiplied,
    transform,ExifOrientationMode::RespectExifOrientation,ColorManagementMode::DoNotColorManage).get();
  auto engine=OcrEngine::TryCreateFromUserProfileLanguages();
  for (auto const& lang:OcrEngine::AvailableRecognizerLanguages()){
    if(!engine || to_string(lang.LanguageTag()).starts_with("zh"))engine=OcrEngine::TryCreateFromLanguage(lang);
  }
  if(!engine)return 7;
  auto results=engine.RecognizeAsync(bitmap).get();
  for(auto const& line:results.Lines()){
    auto text=to_string(line.Text());
    std::fwrite(text.data(),1,text.size(),stdout);
    std::putchar('\n');
  }
  return 0;
}
static int speak(std::vector<uint8_t> const& data,std::string const& language){
  SpeechSynthesizer speaker;
  for(auto const& voice:SpeechSynthesizer::AllVoices()){
    if(to_string(voice.Language()).starts_with(language)){
      speaker.Voice(voice);
      break;
    }
  }
  auto result=speaker.SynthesizeTextToStreamAsync(to_hstring(std::string(data.begin(),data.end()))).get();
  if(result.Size()>28*1024*1024||result.Size()==0)return 3;
  DataReader reader(result.GetInputStreamAt(0));
  const auto count=reader.LoadAsync(static_cast<uint32_t>(result.Size())).get();
  std::vector<uint8_t> bytes(count);
  reader.ReadBytes(bytes);
  return std::fwrite(bytes.data(),1,count,stdout)==count?0:4;
}
int main(int argc,char** argv){
  if(argc<2||argc>3)return 2;
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
  try {
    init_apartment(apartment_type::multi_threaded);
    std::string op=argv[1];
    std::vector<uint8_t> input;
    uint8_t buf[32768];
    while(const auto n=std::fread(buf,1,sizeof buf,stdin)){
      if(input.size()+n>(op=="ocr"?48*1024*1024:32000))return 2;
      input.insert(input.end(),buf,buf+n);
    }
    if(input.empty())return 2;
    if(op=="ocr")return recognize(input);
    if(op=="speak"&&argc==3)return speak(input,argv[2]);
  }catch(...){return 5;}
  return 2;
}
