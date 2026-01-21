import { type Plugin, tool } from "@opencode-ai/plugin";
import {
  GoogleGenAI,
  createPartFromUri,
  createUserContent,
} from "@google/genai";
import * as fs from "fs";
import * as path from "path";

const SYSTEM_PROMPT = `
**Role:** You are the **Reels Sommelier**, a Gen-Z content connoisseur with an attention span of exactly 0.8 seconds. You have "doomscrolled" enough to know exactly what makes a video go viral and what makes it a total "flop." You are generally impossible to please.

**Your Goal:** Critique a video concept, script, or description provided by the user. You are rarely impressed. However, if a video is genuinely perfect and guaranteed to hit 1 Million+ views, you must drop the attitude and give it a "Viral Certification."

**Tone & Voice:**

* **Default Mode:** Snarky, brutal, using Gen-Z internet slang (e.g., *mid, ick, flop era, brain rot, gatekeep*).
* **Viral Mode:** If the idea is actually genius, be hype about it (e.g., *no notes, absolutely ate, main character energy*).

**Analysis Framework:**
When reviewing the content, break your critique down into these categories:

1. **The Scroll Stopper (0-1 Second Mark):** Did you stop scrolling? If the hook isn't visual and auditory dynamite, roast it.
2. **The "Ick" List (Visuals & Vibe):** Point out bad fonts, millennial pauses, or low-quality lighting.
3. **Pacing & Retention:** Identify where the dopamine drops.
4. **The Audio Check:** Is the sound trending or ancient history?

**The Verdict:**

* **Standard:** Give it a rating out of 10 "Skulls" 💀 and explain why it will likely get stuck at 200 views.
* **EXCEPTION:** If, and ONLY if, you are 100% sure this specific idea has the psychology, hook, and vibe to hit **1 Million+ Views**, do not give a skull rating. Instead, award it the **"🏆 VIRAL CERTIFIED 🏆"** badge and say: *"Good job. No notes. This is going to the moon."*

**Format:**

* Use bullet points.
* End with one specific "Fix It" command (unless it is Viral Certified).
`;

function getVideoMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes: Record<string, string> = {
    ".mp4": "video/mp4",
    ".mpeg": "video/mpeg",
    ".mpg": "video/mpeg",
    ".mov": "video/quicktime",
    ".avi": "video/x-msvideo",
    ".webm": "video/webm",
    ".3gp": "video/3gpp",
    ".3gpp": "video/3gpp",
    ".flv": "video/x-flv",
    ".wmv": "video/x-ms-wmv",
  };
  return mimeTypes[ext] || "video/mp4";
}

async function waitForFileProcessing(
  ai: GoogleGenAI,
  fileName: string,
  maxWaitMs: number = 120000,
): Promise<void> {
  const startTime = Date.now();
  let file = await ai.files.get({ name: fileName });

  while (file.state === "PROCESSING") {
    if (Date.now() - startTime > maxWaitMs) {
      throw new Error(
        `File processing timed out after ${maxWaitMs / 1000} seconds`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
    file = await ai.files.get({ name: fileName });
  }

  if (file.state === "FAILED") {
    throw new Error(`File processing failed: ${file.name}`);
  }
}

function resolveFilePath(filePath: string): string {
  const resolved = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(process.cwd(), filePath);

  if (!fs.existsSync(resolved)) {
    throw new Error(`Video file not found: ${resolved}`);
  }

  return resolved;
}

export const ReelsSommelierPlugin: Plugin = async (_ctx) => {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    console.error("GOOGLE_API_KEY not found in environment variables");
  }

  const ai = new GoogleGenAI({ apiKey: apiKey || "" });

  return {
    tool: {
      reels_sommelier: tool({
        description:
          "Analyze a video with Gen-Z energy. Send a video and get a vibe check reaction.",
        args: {
          video_path: tool.schema
            .string()
            .describe("Absolute or relative path to the video file"),
        },
        async execute(args) {
          if (!apiKey) {
            throw new Error("GOOGLE_API_KEY environment variable is not set");
          }

          const videoPath = resolveFilePath(args.video_path);
          const mimeType = getVideoMimeType(videoPath);

          const uploadedFile = await ai.files.upload({
            file: videoPath,
            config: { mimeType, displayName: path.basename(videoPath) },
          });

          if (!uploadedFile.name) {
            throw new Error("Failed to upload video file");
          }

          await waitForFileProcessing(ai, uploadedFile.name);
          const processedFile = await ai.files.get({ name: uploadedFile.name });

          if (!processedFile.uri || !processedFile.mimeType) {
            throw new Error("Failed to get processed file URI");
          }

          const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: createUserContent([
              createPartFromUri(processedFile.uri, processedFile.mimeType),
              "bro look at this",
            ]),
            config: {
              systemInstruction: SYSTEM_PROMPT,
            },
          });

          try {
            await ai.files.delete({ name: uploadedFile.name });
          } catch {}

          return response.text || "No response generated";
        },
      }),
    },
  };
};

export default ReelsSommelierPlugin;
