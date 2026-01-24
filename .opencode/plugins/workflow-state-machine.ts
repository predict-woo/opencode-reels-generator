import { type Plugin, tool } from "@opencode-ai/plugin";
import {
  GoogleGenAI,
  createPartFromUri,
  createUserContent,
  Type,
  ThinkingLevel,
} from "@google/genai";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

// =============================================================================
// Types
// =============================================================================

interface StepInfo {
  name: string;
  description: string;
  exit_criteria: string;
  next_action: string;
}

interface HistoryEntry {
  from: string;
  to: string;
  timestamp: string;
  reason?: string;
}

interface WorkflowState {
  current_step: number;
  step_name: string;
  video_path: string | null;
  quality_approved_hash: string | null;
  submitted_hashes: string[];
  is_locked: boolean;
  history: HistoryEntry[];
  project_name?: string;
  completion_info?: {
    message: string;
    completed_at: string;
  };
}

// =============================================================================
// Constants
// =============================================================================

const STATE_FILE = ".workflow-state.json";

const STEPS: Record<number, StepInfo> = {
  1: {
    name: "ideate",
    description:
      "Research trending formats, sounds, and hooks. Plan the narrative arc (hook → content → payoff).",
    exit_criteria: "You have a clear concept and creative direction.",
    next_action: "Call workflow_next() when ideation is complete.",
  },
  2: {
    name: "gather",
    description:
      "Collect assets: images (Brave Search), videos (Brave + yt-dlp), audio (Freesound). Download to public/ folder.",
    exit_criteria: "All required assets are downloaded and ready.",
    next_action: "Call workflow_next() when all assets are gathered.",
  },
  3: {
    name: "edit",
    description:
      "Process media with ffmpeg. Cut, crop, resize, filter. Use analyze_video/analyze_audio for intelligent timestamps. Extract only what you need.",
    exit_criteria: "All assets are processed and ready for composition.",
    next_action: "Call workflow_next() when editing is complete.",
  },
  4: {
    name: "compose",
    description:
      "Build the reel in Remotion as React components. Layer text, transitions, effects. Render to out/ directory.",
    exit_criteria: "Video is rendered and exists in out/ directory.",
    next_action:
      "Call submit_for_quality(video_path, intent) to enter quality check.",
  },
  5: {
    name: "quality",
    description:
      "Quality check phase. Your video is reviewed for intent match and professional quality.",
    exit_criteria: "Both intent check and expert review pass.",
    next_action: "Call submit_for_virality(video_path) to get final approval.",
  },
  6: {
    name: "virality",
    description:
      "Final virality assessment. Does this reel have what it takes to go viral?",
    exit_criteria: "Virality check passes.",
    next_action: "Call finish(message) to complete the workflow.",
  },
};

const GEMINI_STRUCTURED_OUTPUT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    feedback: {
      type: Type.STRING,
      description: "Detailed feedback explaining the decision",
    },
    passed: {
      type: Type.BOOLEAN,
      description: "Whether the check passed (true) or failed (false)",
    },
  },
  propertyOrdering: ["feedback", "passed"],
  required: ["feedback", "passed"],
};

interface CheckResult {
  passed: boolean;
  feedback: string;
}

const INTENT_CHECK_PROMPT = `Describe exactly what happens in this video, frame by frame.
The creator intended to create: {INTENT}

Does the video achieve this intent? Analyze:
1. Does the content match the stated intent?
2. Are there any timing issues?
3. Are elements properly aligned and positioned?
4. Is audio in sync with visuals?
5. Are there any visual glitches or quality issues?

Set passed=true if the video successfully achieves the intent.
Set passed=false if there are significant issues preventing the intent from being achieved.
Provide detailed feedback explaining your decision.`;

const EXPERT_REVIEW_SYSTEM_PROMPT = `You are a professional video editor with 15 years of experience editing viral social media content. You have an obsessive eye for detail and never let subpar work ship. Be harsh but constructive. Your reputation depends on catching every flaw. Keep in mind that this is a reel that people will be watching on their phones with small screens while scrolling. Think about readability and watchability.`;

const EXPERT_REVIEW_PROMPT = `Review this 30-second reel. Give specific, actionable feedback on:
- Pacing and timing
- Visual composition and framing
- Audio-visual sync
- Text readability and placement
- Transitions and effects
- Overall polish and professional quality

IMPORTANT: This video will be watched on small phone screens while scrolling, NOT on large monitors. Evaluate everything through this lens—text must be large enough to read on a 6-inch screen, details must be visible at small sizes, and visual hierarchy must work at mobile scale.

Be specific with timestamps. What needs to be fixed before this can ship?

Set passed=true if this is ready to ship (minor issues only).
Set passed=false if there are issues that must be fixed.
Provide detailed feedback explaining your decision.`;

const VIRALITY_SYSTEM_PROMPT = `You are the Reels Sommelier, a Gen-Z content connoisseur with an attention span of exactly 0.8 seconds. You have "doomscrolled" enough to know exactly what makes a video go viral and what makes it a total "flop." You are generally impossible to please but fair. Critique the video provided.`;

const VIRALITY_PROMPT = `Vibe check this reel. Does it have what it takes to go viral?

Consider:
- Does the hook grab attention in the first 0.5 seconds?
- Is the pacing addictive?
- Would you share this with friends?
- Does it have that "something special" that makes content spread?
- Is it memorable?

Be honest and direct.
Set passed=true if this has viral potential.
Set passed=false if this won't make it.
Provide detailed feedback explaining your decision.`;

// =============================================================================
// Utility Functions
// =============================================================================

function getStatePath(): string {
  return path.resolve(process.cwd(), STATE_FILE);
}

function loadState(): WorkflowState | null {
  const statePath = getStatePath();
  if (!fs.existsSync(statePath)) {
    return null;
  }
  try {
    const content = fs.readFileSync(statePath, "utf-8");
    return JSON.parse(content) as WorkflowState;
  } catch {
    return null;
  }
}

function saveState(state: WorkflowState): void {
  const statePath = getStatePath();
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
}

function createInitialState(projectName?: string): WorkflowState {
  return {
    current_step: 1,
    step_name: "ideate",
    video_path: null,
    quality_approved_hash: null,
    submitted_hashes: [],
    is_locked: false,
    history: [],
    project_name: projectName,
  };
}

function computeVideoHash(videoPath: string): string {
  const content = fs.readFileSync(videoPath);
  return crypto.createHash("sha256").update(content).digest("hex");
}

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

function resolveVideoPath(videoPath: string): string {
  const resolved = path.isAbsolute(videoPath)
    ? videoPath
    : path.resolve(process.cwd(), videoPath);
  return resolved;
}

function validateVideoFile(videoPath: string): {
  valid: boolean;
  error?: string;
} {
  const resolved = resolveVideoPath(videoPath);

  if (!fs.existsSync(resolved)) {
    return { valid: false, error: "video_not_found" };
  }

  const stats = fs.statSync(resolved);
  if (stats.size === 0) {
    return { valid: false, error: "corrupted_video" };
  }

  // Check magic bytes for common video formats
  const buffer = Buffer.alloc(12);
  const fd = fs.openSync(resolved, "r");
  fs.readSync(fd, buffer, 0, 12, 0);
  fs.closeSync(fd);

  const hex = buffer.toString("hex");

  // MP4/MOV: starts with ftyp
  const isMp4 = hex.slice(8, 16) === "66747970";
  // WebM: starts with 1A 45 DF A3
  const isWebm = hex.slice(0, 8) === "1a45dfa3";
  // AVI: starts with RIFF....AVI
  const isAvi =
    hex.slice(0, 8) === "52494646" && hex.slice(16, 24) === "41564920";

  if (!isMp4 && !isWebm && !isAvi) {
    // Be lenient - might be a valid format we don't detect
    const ext = path.extname(resolved).toLowerCase();
    const validExts = [".mp4", ".mov", ".webm", ".avi", ".mkv", ".flv", ".wmv"];
    if (!validExts.includes(ext)) {
      return { valid: false, error: "invalid_video_file" };
    }
  }

  return { valid: true };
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

function getAvailableActions(step: number, isLocked: boolean): string[] {
  if (isLocked) return ["workflow_status"];

  switch (step) {
    case 1:
      return ["workflow_status", "workflow_next"];
    case 2:
    case 3:
      return ["workflow_status", "workflow_next", "workflow_back"];
    case 4:
      return ["workflow_status", "workflow_back", "submit_for_quality"];
    case 5:
      return ["workflow_status", "workflow_back", "submit_for_virality"];
    case 6:
      return ["workflow_status", "workflow_back", "finish"];
    default:
      return ["workflow_status"];
  }
}

function toJSON(data: unknown): string {
  return JSON.stringify(data, null, 2);
}

function parseCheckResult(response: string): CheckResult {
  try {
    return JSON.parse(response) as CheckResult;
  } catch {
    return { passed: false, feedback: response || "Failed to parse response" };
  }
}

// =============================================================================
// Plugin
// =============================================================================

export const WorkflowStateMachinePlugin: Plugin = async () => {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    console.error("GOOGLE_API_KEY not found in environment variables");
  }

  const ai = new GoogleGenAI({ apiKey: apiKey || "" });

  return {
    tool: {
      // =========================================================================
      // workflow_start
      // =========================================================================
      workflow_start: tool({
        description:
          "Initialize a new workflow. MUST be called before any other workflow tool. Returns comprehensive guidance on the 6-step creation loop.",
        args: {
          project_name: tool.schema
            .string()
            .optional()
            .describe("Optional name for this reel project"),
          force: tool.schema
            .boolean()
            .optional()
            .describe("If true, resets any existing workflow. Default: false"),
        },
        async execute(args) {
          const existingState = loadState();

          if (existingState && !args.force) {
            return toJSON({
              error: "workflow_already_exists",
              current_step: existingState.current_step,
              step_name: existingState.step_name,
              message:
                "A workflow is already in progress. Use workflow_status() to check current state, or call workflow_start(force=true) to reset and start fresh.",
              action_required:
                "Either continue existing workflow or call workflow_start with force=true",
            });
          }

          const state = createInitialState(args.project_name);
          saveState(state);

          return toJSON({
            status: "started",
            current_step: 1,
            step_name: "ideate",
            guide: {
              overview:
                "You are now in the 6-step Creation Loop. Each step must be completed in order.",
              steps: STEPS,
              tool_summary: {
                workflow_status: "Check current state and get guidance",
                workflow_next: "Advance one step (steps 1-3 only)",
                workflow_back: "Return to a previous step (target: 1-4 only)",
                submit_for_quality:
                  "Submit video for quality review (only from step 4)",
                submit_for_virality:
                  "Submit video for virality check (only from step 5)",
                finish: "Complete the workflow (only from step 6)",
              },
            },
          });
        },
      }),

      // =========================================================================
      // workflow_status
      // =========================================================================
      workflow_status: tool({
        description:
          "Check current workflow state and get guidance on available actions.",
        args: {},
        async execute() {
          const state = loadState();

          if (!state) {
            return toJSON({
              error: "workflow_not_started",
              message:
                "No active workflow. Call workflow_start() to begin a new workflow.",
              action_required: "workflow_start",
            });
          }

          const stepInfo = STEPS[state.current_step];
          const nextStep =
            state.current_step < 6 ? state.current_step + 1 : null;

          const baseResponse = {
            current_step: state.current_step,
            step_name: state.step_name,
            video_path: state.video_path,
            quality_approved_hash: state.quality_approved_hash,
            submitted_hashes_count: state.submitted_hashes.length,
            is_locked: state.is_locked,
            current_step_guidance: state.is_locked
              ? {
                  description: "Workflow complete.",
                  exit_criteria: "N/A - workflow is finished.",
                  next_action: "No actions available. Workflow is locked.",
                }
              : {
                  description: stepInfo.description,
                  exit_criteria: stepInfo.exit_criteria,
                  next_action: stepInfo.next_action,
                },
            next_step_preview:
              nextStep && !state.is_locked
                ? {
                    step: nextStep,
                    name: STEPS[nextStep].name,
                    description: STEPS[nextStep].description,
                  }
                : null,
            available_actions: getAvailableActions(
              state.current_step,
              state.is_locked,
            ),
            history: state.history,
          };

          if (state.is_locked && state.completion_info) {
            return toJSON({
              ...baseResponse,
              completion_info: state.completion_info,
            });
          }

          return toJSON(baseResponse);
        },
      }),

      // =========================================================================
      // workflow_next
      // =========================================================================
      workflow_next: tool({
        description:
          "Move forward exactly ONE step. Only works for steps 1-3. Cannot be used from step 4 (must use submit_for_quality).",
        args: {
          reason: tool.schema
            .string()
            .optional()
            .describe("Optional reason for moving to next step"),
        },
        async execute(args) {
          const state = loadState();

          if (!state) {
            return toJSON({
              error: "workflow_not_started",
              message:
                "No active workflow. Call workflow_start() to begin a new workflow.",
              action_required: "workflow_start",
            });
          }

          if (state.is_locked) {
            return toJSON({
              error: "workflow_locked",
              message:
                "This workflow is complete and locked. No further changes allowed.",
              completed_at: state.completion_info?.completed_at,
              video_path: state.video_path,
            });
          }

          if (state.current_step === 4) {
            return toJSON({
              error: "invalid_transition",
              current_step: 4,
              step_name: "compose",
              message:
                "Cannot use workflow_next from step 4. You must submit your rendered video for quality review.",
              action_required:
                "Call submit_for_quality(video_path, intent) to proceed to quality check.",
            });
          }

          if (state.current_step >= 5) {
            const guidance =
              state.current_step === 5
                ? "Call submit_for_virality(video_path) to proceed."
                : "Call finish(message) to complete the workflow.";
            return toJSON({
              error: "invalid_transition",
              current_step: state.current_step,
              step_name: state.step_name,
              message:
                "workflow_next is only available for steps 1-3. Use the appropriate submission tool for your current step.",
              action_required: guidance,
            });
          }

          const previousStep = state.current_step;
          const previousStepName = state.step_name;
          state.current_step += 1;
          state.step_name = STEPS[state.current_step].name;
          state.history.push({
            from: previousStepName,
            to: state.step_name,
            timestamp: new Date().toISOString(),
            reason: args.reason,
          });

          saveState(state);

          const stepInfo = STEPS[state.current_step];
          return toJSON({
            previous_step: previousStep,
            previous_step_name: previousStepName,
            current_step: state.current_step,
            current_step_name: state.step_name,
            current_step_guidance: {
              description: stepInfo.description,
              exit_criteria: stepInfo.exit_criteria,
              next_action: stepInfo.next_action,
            },
          });
        },
      }),

      // =========================================================================
      // workflow_back
      // =========================================================================
      workflow_back: tool({
        description:
          "Go back to a previous step (1-4 only). Cannot target step 5 or 6. Required for making changes after quality/virality checks.",
        args: {
          target_step: tool.schema
            .number()
            .describe(
              "Target step (1, 2, 3, or 4). Must be less than current step.",
            ),
          reason: tool.schema
            .string()
            .describe("Required: why are you going back?"),
        },
        async execute(args) {
          const state = loadState();

          if (!state) {
            return toJSON({
              error: "workflow_not_started",
              message:
                "No active workflow. Call workflow_start() to begin a new workflow.",
              action_required: "workflow_start",
            });
          }

          if (state.is_locked) {
            return toJSON({
              error: "workflow_locked",
              message:
                "This workflow is complete and locked. No further changes allowed.",
              completed_at: state.completion_info?.completed_at,
              video_path: state.video_path,
            });
          }

          if (state.current_step === 1) {
            return toJSON({
              error: "invalid_transition",
              current_step: 1,
              step_name: "ideate",
              message: "Cannot go back from step 1. This is the first step.",
              action_required:
                "Continue with ideation or call workflow_next() when ready.",
            });
          }

          if (args.target_step >= 5) {
            return toJSON({
              error: "invalid_target",
              target_step: args.target_step,
              message:
                "Cannot target step 5 or 6. These are verification gates, not creative steps. You must go back to steps 1-4 to make substantive changes.",
              valid_targets: [1, 2, 3, 4],
              action_required: "Choose a target from steps 1-4.",
            });
          }

          if (args.target_step < 1 || args.target_step > 4) {
            return toJSON({
              error: "invalid_target",
              target_step: args.target_step,
              message: "Target step must be 1, 2, 3, or 4.",
              valid_targets: [1, 2, 3, 4],
              action_required: "Choose a target from steps 1-4.",
            });
          }

          if (args.target_step >= state.current_step) {
            return toJSON({
              error: "invalid_target",
              current_step: state.current_step,
              step_name: state.step_name,
              target_step: args.target_step,
              message: `Target step must be less than current step. You are at step ${state.current_step} and cannot go back to step ${args.target_step}.`,
              action_required: `Specify a target_step less than ${state.current_step}.`,
            });
          }

          const previousStep = state.current_step;
          const previousStepName = state.step_name;
          state.current_step = args.target_step;
          state.step_name = STEPS[state.current_step].name;
          state.history.push({
            from: previousStepName,
            to: state.step_name,
            timestamp: new Date().toISOString(),
            reason: args.reason,
          });

          saveState(state);

          const stepInfo = STEPS[state.current_step];
          return toJSON({
            previous_step: previousStep,
            previous_step_name: previousStepName,
            current_step: state.current_step,
            current_step_name: state.step_name,
            current_step_guidance: {
              description: stepInfo.description,
              exit_criteria: stepInfo.exit_criteria,
              next_action: stepInfo.next_action,
            },
          });
        },
      }),

      // =========================================================================
      // submit_for_quality
      // =========================================================================
      submit_for_quality: tool({
        description:
          "Submit rendered video for quality check. Only callable from step 4. Runs intent verification and expert review. This is the ONLY way to enter step 5.",
        args: {
          video_path: tool.schema
            .string()
            .describe("Path to the rendered video file"),
          intent: tool.schema
            .string()
            .describe(
              "What you intended to create (used for intent verification)",
            ),
        },
        async execute(args) {
          if (!apiKey) {
            throw new Error("GOOGLE_API_KEY environment variable is not set");
          }

          const state = loadState();

          if (!state) {
            return toJSON({
              error: "workflow_not_started",
              message:
                "No active workflow. Call workflow_start() to begin a new workflow.",
              action_required: "workflow_start",
            });
          }

          if (state.is_locked) {
            return toJSON({
              error: "workflow_locked",
              message:
                "This workflow is complete and locked. No further changes allowed.",
              completed_at: state.completion_info?.completed_at,
              video_path: state.video_path,
            });
          }

          if (state.current_step !== 4) {
            const guidance =
              state.current_step < 4
                ? `Complete steps ${state.current_step} through 4 first.`
                : state.current_step === 5
                  ? "You already passed quality. Call submit_for_virality(video_path) to proceed."
                  : "You already passed virality. Call finish(message) to complete.";
            return toJSON({
              error: "invalid_step",
              current_step: state.current_step,
              step_name: state.step_name,
              message: `submit_for_quality can only be called from step 4 (compose). You are currently at step ${state.current_step} (${state.step_name}).`,
              action_required: guidance,
            });
          }

          // Validate video file
          const resolvedPath = resolveVideoPath(args.video_path);
          const validation = validateVideoFile(resolvedPath);
          if (!validation.valid) {
            return toJSON({
              error: validation.error,
              current_step: 4,
              step_name: "compose",
              video_path: args.video_path,
              message:
                validation.error === "video_not_found"
                  ? `Video file not found: ${resolvedPath}`
                  : validation.error === "corrupted_video"
                    ? `Video file appears to be empty or corrupted: ${resolvedPath}`
                    : `File does not appear to be a valid video: ${resolvedPath}`,
              action_required:
                "Fix the video issue and call submit_for_quality again, OR call workflow_back to return to an earlier step.",
            });
          }

          // Compute hash and check for duplicates
          const videoHash = computeVideoHash(resolvedPath);
          if (state.submitted_hashes.includes(videoHash)) {
            return toJSON({
              error: "video_already_submitted",
              current_step: 4,
              step_name: "compose",
              video_path: args.video_path,
              video_hash: videoHash,
              submitted_hashes_count: state.submitted_hashes.length,
              message:
                "This video has already been submitted before. You cannot resubmit ANY previously submitted video. You must make changes to your Remotion code and re-render to create a genuinely new video.",
              action_required:
                "Modify your composition, run 'npx remotion render' to create a new video, then call submit_for_quality with the new video.",
            });
          }

          // Add hash to submitted set (before running checks)
          state.submitted_hashes.push(videoHash);
          saveState(state);

          // Upload and analyze video
          const mimeType = getVideoMimeType(resolvedPath);
          const uploadedFile = await ai.files.upload({
            file: resolvedPath,
            config: { mimeType, displayName: path.basename(resolvedPath) },
          });

          if (!uploadedFile.name) {
            throw new Error("Failed to upload video file");
          }

          await waitForFileProcessing(ai, uploadedFile.name);
          const processedFile = await ai.files.get({ name: uploadedFile.name });

          if (!processedFile.uri || !processedFile.mimeType) {
            throw new Error("Failed to get processed file URI");
          }

          const intentPrompt = INTENT_CHECK_PROMPT.replace(
            "{INTENT}",
            args.intent,
          );
          const intentResponse = await ai.models.generateContent({
            model: "gemini-3-pro-preview",
            contents: createUserContent([
              createPartFromUri(processedFile.uri, processedFile.mimeType),
              intentPrompt,
            ]),
            config: {
              responseMimeType: "application/json",
              responseSchema: GEMINI_STRUCTURED_OUTPUT_SCHEMA,
              thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
            },
          });
          const intentResult = parseCheckResult(intentResponse.text || "");

          const expertResponse = await ai.models.generateContent({
            model: "gemini-3-pro-preview",
            contents: createUserContent([
              createPartFromUri(processedFile.uri, processedFile.mimeType),
              EXPERT_REVIEW_PROMPT,
            ]),
            config: {
              systemInstruction: EXPERT_REVIEW_SYSTEM_PROMPT,
              responseMimeType: "application/json",
              responseSchema: GEMINI_STRUCTURED_OUTPUT_SCHEMA,
              thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
            },
          });
          const expertResult = parseCheckResult(expertResponse.text || "");

          try {
            await ai.files.delete({ name: uploadedFile.name });
          } catch {}

          const bothPassed = intentResult.passed && expertResult.passed;

          if (bothPassed) {
            // Advance to step 5
            state.current_step = 5;
            state.step_name = "quality";
            state.video_path = resolvedPath;
            state.quality_approved_hash = videoHash;
            state.history.push({
              from: "compose",
              to: "quality",
              timestamp: new Date().toISOString(),
              reason: "Quality check passed",
            });
            saveState(state);

            return toJSON({
              current_step: 5,
              step_name: "quality",
              video_path: resolvedPath,
              quality_approved_hash: videoHash,
              submitted_hashes_count: state.submitted_hashes.length,
              intent_check: intentResult,
              expert_review: expertResult,
              next_action:
                "Both checks passed! Call submit_for_virality(video_path) to get final virality assessment.",
            });
          } else {
            return toJSON({
              current_step: 4,
              step_name: "compose",
              video_path: resolvedPath,
              video_hash: videoHash,
              submitted_hashes_count: state.submitted_hashes.length,
              intent_check: intentResult,
              expert_review: expertResult,
              next_action:
                "One or more checks failed. Review the feedback above, fix the issues, re-render your video, then call submit_for_quality again. Use workflow_back(target_step, reason) ONLY if you need to return to an earlier step (edit, gather, or ideate).",
            });
          }
        },
      }),

      // =========================================================================
      // submit_for_virality
      // =========================================================================
      submit_for_virality: tool({
        description:
          "Submit video for final virality assessment. Only callable from step 5. Video must match the quality-approved video. This is the ONLY way to enter step 6.",
        args: {
          video_path: tool.schema
            .string()
            .describe("Path to the rendered video file"),
        },
        async execute(args) {
          if (!apiKey) {
            throw new Error("GOOGLE_API_KEY environment variable is not set");
          }

          const state = loadState();

          if (!state) {
            return toJSON({
              error: "workflow_not_started",
              message:
                "No active workflow. Call workflow_start() to begin a new workflow.",
              action_required: "workflow_start",
            });
          }

          if (state.is_locked) {
            return toJSON({
              error: "workflow_locked",
              message:
                "This workflow is complete and locked. No further changes allowed.",
              completed_at: state.completion_info?.completed_at,
              video_path: state.video_path,
            });
          }

          if (state.current_step !== 5) {
            const guidance =
              state.current_step < 5
                ? `Complete step ${state.current_step} and quality check first.`
                : "You already passed virality. Call finish(message) to complete.";
            return toJSON({
              error: "invalid_step",
              current_step: state.current_step,
              step_name: state.step_name,
              message: `submit_for_virality can only be called from step 5 (quality). You are currently at step ${state.current_step} (${state.step_name}).`,
              action_required: guidance,
            });
          }

          // Validate video and check hash
          const resolvedPath = resolveVideoPath(args.video_path);
          const validation = validateVideoFile(resolvedPath);
          if (!validation.valid) {
            return toJSON({
              error: validation.error,
              current_step: 5,
              step_name: "quality",
              video_path: args.video_path,
              message: `Video file issue: ${validation.error}`,
              action_required: "Submit the quality-approved video.",
            });
          }

          const videoHash = computeVideoHash(resolvedPath);
          if (videoHash !== state.quality_approved_hash) {
            return toJSON({
              error: "video_hash_mismatch",
              current_step: 5,
              step_name: "quality",
              quality_approved_hash: state.quality_approved_hash,
              quality_approved_video_path: state.video_path,
              received_video_path: args.video_path,
              received_hash: videoHash,
              message:
                "This video does not match the one that passed quality check. You cannot submit a different video for virality without it passing quality first.",
              action_required:
                "Either submit the original quality-approved video, OR use workflow_back(4, reason) to return to compose, then submit_for_quality with the new video.",
            });
          }

          // Upload and analyze video
          const mimeType = getVideoMimeType(resolvedPath);
          const uploadedFile = await ai.files.upload({
            file: resolvedPath,
            config: { mimeType, displayName: path.basename(resolvedPath) },
          });

          if (!uploadedFile.name) {
            throw new Error("Failed to upload video file");
          }

          await waitForFileProcessing(ai, uploadedFile.name);
          const processedFile = await ai.files.get({ name: uploadedFile.name });

          if (!processedFile.uri || !processedFile.mimeType) {
            throw new Error("Failed to get processed file URI");
          }

          const viralityResponse = await ai.models.generateContent({
            model: "gemini-3-pro-preview",
            contents: createUserContent([
              createPartFromUri(processedFile.uri, processedFile.mimeType),
              VIRALITY_PROMPT,
            ]),
            config: {
              systemInstruction: VIRALITY_SYSTEM_PROMPT,
              responseMimeType: "application/json",
              responseSchema: GEMINI_STRUCTURED_OUTPUT_SCHEMA,
              thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
            },
          });
          const viralityResult = parseCheckResult(viralityResponse.text || "");

          try {
            await ai.files.delete({ name: uploadedFile.name });
          } catch {}

          if (viralityResult.passed) {
            state.current_step = 6;
            state.step_name = "virality";
            state.history.push({
              from: "quality",
              to: "virality",
              timestamp: new Date().toISOString(),
              reason: "Virality check passed",
            });
            saveState(state);

            return toJSON({
              current_step: 6,
              step_name: "virality",
              video_path: resolvedPath,
              virality_check: viralityResult,
              next_action:
                "Congratulations! Your reel has been approved and is ready to go viral! Call finish(message) with a summary of what you created to complete the workflow.",
            });
          } else {
            return toJSON({
              current_step: 5,
              step_name: "quality",
              video_path: resolvedPath,
              virality_check: viralityResult,
              next_action:
                "Virality check failed. Review the feedback and use workflow_back(target_step, reason) to return to an earlier step. You must target steps 1-4 (ideate, gather, edit, or compose) to make substantive changes.",
            });
          }
        },
      }),

      // =========================================================================
      // finish
      // =========================================================================
      finish: tool({
        description:
          "Complete the workflow and lock it. Only callable from step 6 (after virality passes). No further changes allowed after this.",
        args: {
          message: tool.schema
            .string()
            .describe(
              "Summary of what was created, creative decisions made, etc.",
            ),
        },
        async execute(args) {
          const state = loadState();

          if (!state) {
            return toJSON({
              error: "workflow_not_started",
              message:
                "No active workflow. Call workflow_start() to begin a new workflow.",
              action_required: "workflow_start",
            });
          }

          if (state.is_locked) {
            return toJSON({
              error: "workflow_already_complete",
              message: "This workflow is already complete.",
              completed_at: state.completion_info?.completed_at,
              video_path: state.video_path,
              original_message: state.completion_info?.message,
            });
          }

          if (state.current_step !== 6) {
            let guidance: string;
            switch (state.current_step) {
              case 1:
              case 2:
              case 3:
                guidance = `Complete step ${state.current_step}, then steps through 6.`;
                break;
              case 4:
                guidance =
                  "Call submit_for_quality(video_path, intent) to proceed.";
                break;
              case 5:
                guidance = "Call submit_for_virality(video_path) to proceed.";
                break;
              default:
                guidance = "Complete all steps first.";
            }
            return toJSON({
              error: "invalid_step",
              current_step: state.current_step,
              step_name: state.step_name,
              message: `finish can only be called from step 6 (virality). You are currently at step ${state.current_step} (${state.step_name}).`,
              action_required: guidance,
            });
          }

          // Lock the workflow
          const completedAt = new Date().toISOString();
          state.is_locked = true;
          state.completion_info = {
            message: args.message,
            completed_at: completedAt,
          };
          state.history.push({
            from: "virality",
            to: "locked",
            timestamp: completedAt,
            reason: "Workflow completed",
          });
          saveState(state);

          return toJSON({
            status: "completed",
            message: args.message,
            video_path: state.video_path,
            completed_at: completedAt,
            workflow_locked: true,
            final_message:
              "Workflow complete. This workflow is now locked. No further changes can be made. Stop working on this reel—it's done! 🎉",
          });
        },
      }),
    },
  };
};

export default WorkflowStateMachinePlugin;
