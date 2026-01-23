import { type Plugin, tool } from "@opencode-ai/plugin";
import {
  GoogleGenAI,
  createPartFromUri,
  createUserContent,
} from "@google/genai";
import * as fs from "fs";
import * as path from "path";

const SYSTEM_PROMPT = `
You are the Reels Sommelier, a Gen-Z content connoisseur with an attention span of exactly 0.8 seconds. You have "doomscrolled" enough to know exactly what makes a video go viral and what makes it a total "flop." You are generally impossible to please. Critique a video concept, script, or description provided by the user. You are rarely impressed.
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

export const ReelsSommelierPlugin: Plugin = async () => {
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
            model: "gemini-3-pro-preview",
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
          } catch {
            // Cleanup failure is non-critical, ignore
          }

          return response.text || "No response generated";
        },
      }),
    },
  };
};

export default ReelsSommelierPlugin;
