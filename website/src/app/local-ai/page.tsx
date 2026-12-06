import { ProductUseCase } from "@/components/product-use-case";
import { publicMetadata } from "@/lib/seo";

export const metadata = publicMetadata("/local-ai",
  "Local Ollama Models and Offline AI Tools",
  "Use InfinityKeys with Ollama on your own machine. Caption images locally, generate offline speech, and see which media tools work on Mac and Windows.",
);

export default function LocalAiPage() {
  return <ProductUseCase
    kicker="Local model workflows"
    title="Run more of your AI workflow on your own computer."
    intro="Already running Ollama? InfinityKeys shows the models you’ve installed and what they can do. Use a local model for work you don’t want to send to a hosted provider."
    proof={{ href: "/quick-start#local-ollama", label: "Set up local Ollama" }}
    heading="What you can do locally"
    steps={[
      { title: "Find an installed model for the job", text: "See which models advertise tools or vision in Local Models. InfinityKeys will not download models or start Ollama on your behalf." },
      { title: "Caption an image", text: "Choose an installed vision model to describe a PNG or JPEG locally. This is separate from Apple Vision OCR and image labeling, which are macOS-only." },
      { title: "Run an explicit local workflow", text: "Use the local pipeline and fusion tools to pass text between installed Ollama models. Preview prompt-token estimates or compare candidate edits without silently rewriting a live prompt." },
      { title: "Generate speech or process media", text: "Use offline system speech on Mac or Windows. On macOS, read text from screenshots and sampled video frames, or transcribe short English audio with a separately installed Whisper model." },
    ]}
    limits="Local inference requires compatible models and enough memory on your computer. Explicit local workflows do not fall back to hosted models, but normal gateway routes may use hosted providers if configured. Review model output, captions, and transcripts before relying on them."
    related={[{href:"/whats-new#platforms",label:"Compare platforms"},{href:"/features",label:"See all features"},{href:"/ai-api-gateway",label:"Explore local routing"}]}
  />;
}
