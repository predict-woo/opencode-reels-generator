import { type Plugin, tool } from "@opencode-ai/plugin";
import {
  GoogleGenAI,
  createPartFromUri,
  createUserContent,
} from "@google/genai";
import * as fs from "fs";
import * as path from "path";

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

function getAudioMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes: Record<string, string> = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".aac": "audio/aac",
    ".ogg": "audio/ogg",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".wma": "audio/x-ms-wma",
    ".aiff": "audio/aiff",
    ".opus": "audio/opus",
  };
  return mimeTypes[ext] || "audio/mpeg";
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

function resolveFilePath(filePath: string, type: string): string {
  const resolved = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(process.cwd(), filePath);

  if (!fs.existsSync(resolved)) {
    throw new Error(`${type} file not found: ${resolved}`);
  }

  return resolved;
}

export const GeminiVideoPlugin: Plugin = async () => {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    console.error("GOOGLE_API_KEY not found in environment variables");
  }

  const ai = new GoogleGenAI({ apiKey: apiKey || "" });
  const defaultModel = "gemini-3-pro-preview";

  return {
    tool: {
      analyze_video: tool({
        description:
          "Analyze a video file using Google Gemini. Upload a video and ask any question about its content, scenes, objects, actions, or audio.",
        args: {
          video_path: tool.schema
            .string()
            .describe("Absolute or relative path to the video file"),
          prompt: tool.schema
            .string()
            .describe("Question or instruction about the video content"),
          model: tool.schema
            .string()
            .optional()
            .describe(
              "Gemini model to use (default: gemini-2.5-flash). Options: gemini-2.5-pro, gemini-2.5-flash",
            ),
          system_prompt: tool.schema
            .string()
            .optional()
            .describe(
              "System prompt to guide the model's behavior and analysis style (e.g., 'You are a video accessibility expert')",
            ),
        },
        async execute(args) {
          if (!apiKey) {
            throw new Error("GOOGLE_API_KEY environment variable is not set");
          }

          const videoPath = resolveFilePath(args.video_path, "Video");
          const model = args.model || defaultModel;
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
            model,
            contents: createUserContent([
              createPartFromUri(processedFile.uri, processedFile.mimeType),
              args.prompt,
            ]),
            config: args.system_prompt
              ? { systemInstruction: args.system_prompt }
              : undefined,
          });

          try {
            await ai.files.delete({ name: uploadedFile.name });
          } catch {
            // Cleanup failure is non-critical, ignore
          }

          return response.text || "No response generated";
        },
      }),

      analyze_audio: tool({
        description:
          "Analyze an audio file using Google Gemini. Upload audio and ask any question about its content, speech, music, sounds, or transcription.",
        args: {
          audio_path: tool.schema
            .string()
            .describe("Absolute or relative path to the audio file"),
          prompt: tool.schema
            .string()
            .describe("Question or instruction about the audio content"),
          system_prompt: tool.schema
            .string()
            .optional()
            .describe(
              "System prompt to guide the model's behavior and analysis style (e.g., 'You are an audio transcription expert')",
            ),
        },
        async execute(args) {
          if (!apiKey) {
            throw new Error("GOOGLE_API_KEY environment variable is not set");
          }

          const audioPath = resolveFilePath(args.audio_path, "Audio");
          const model = "gemini-3-flash-preview";
          const mimeType = getAudioMimeType(audioPath);

          const uploadedFile = await ai.files.upload({
            file: audioPath,
            config: { mimeType, displayName: path.basename(audioPath) },
          });

          if (!uploadedFile.name) {
            throw new Error("Failed to upload audio file");
          }

          await waitForFileProcessing(ai, uploadedFile.name);
          const processedFile = await ai.files.get({ name: uploadedFile.name });

          if (!processedFile.uri || !processedFile.mimeType) {
            throw new Error("Failed to get processed file URI");
          }

          const response = await ai.models.generateContent({
            model,
            contents: createUserContent([
              createPartFromUri(processedFile.uri, processedFile.mimeType),
              args.prompt,
            ]),
            config: args.system_prompt
              ? { systemInstruction: args.system_prompt }
              : undefined,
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

export default GeminiVideoPlugin;
