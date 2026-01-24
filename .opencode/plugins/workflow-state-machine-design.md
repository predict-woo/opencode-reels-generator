# Workflow State Machine Plugin - Design Document

## Overview

A plugin that enforces the 6-step creation loop by tracking agent state and controlling transitions. The goal is to make it **impossible** for agents to skip verification steps or assume fixes worked without re-running checks. This should only be callable from the main agent, not its subagents.

---

## The Problem

Even with explicit instructions in AGENTS.md, agents tend to:

1. Skip forward multiple steps at once
2. Fix issues and assume they passed verification without re-running it
3. Move to Sommelier without actually passing quality check

**Solution**: Enforce state transitions programmatically. The agent cannot proceed without calling the right tools, and those tools enforce the rules.

---

## State Persistence

All workflow state is persisted to a JSON file (e.g., `.workflow-state.json`) that:

- Is added to `.gitignore` so the agent cannot directly read/modify it
- Survives session interruptions
- Tracks current step, video path, history, and lock status
- **Tracks ALL previously submitted video hashes** (as a set) to prevent resubmitting any previously failed video
- Tracks the "quality-approved hash" separately (the hash of the video that passed quality check)

---

## Common Error Responses

### Workflow Not Started Error

Returned by any tool (except `workflow_start`) when no active workflow exists:

```typescript
{
  error: "workflow_not_started",
  message: "No active workflow. Call workflow_start() to begin a new workflow.",
  action_required: "workflow_start"
}
```

### Workflow Locked Error

Returned by any state-changing tool when workflow is already complete:

```typescript
{
  error: "workflow_locked",
  message: "This workflow is complete and locked. No further changes allowed.",
  completed_at: string,  // ISO timestamp
  video_path: string
}
```

---

## Tools

### 1. `workflow_start`

**Purpose**: Initialize a new workflow. MUST be called before any other workflow tool.

**Args**:

```typescript
{
  project_name?: string,  // Optional: name for this reel project
  force?: boolean         // Optional: if true, resets existing workflow. Default: false
}
```

**Behavior**:

1. Check if workflow already exists
2. If exists and `force` is false: return error
3. If exists and `force` is true: reset workflow
4. Create workflow state JSON file
5. Set current step to 1 (ideate)
6. Clear all state: history, `submitted_hashes` set, `quality_approved_hash`, video path
7. Return comprehensive guidance

**Returns (success)**:

```typescript
{
  status: "started",
  current_step: 1,
  step_name: "ideate",

  // Comprehensive guide to the workflow
  guide: {
    overview: "You are now in the 6-step Creation Loop. Each step must be completed in order.",

    steps: {
      1: {
        name: "ideate",
        description: "Research trending formats, sounds, and hooks. Plan the narrative arc (hook → content → payoff).",
        exit_criteria: "You have a clear concept and creative direction.",
        next_action: "Call workflow_next() when ideation is complete."
      },
      2: {
        name: "gather",
        description: "Collect assets: images (Brave Search), videos (Brave + yt-dlp), audio (Freesound). Download to public/ folder.",
        exit_criteria: "All required assets are downloaded and ready.",
        next_action: "Call workflow_next() when all assets are gathered."
      },
      3: {
        name: "edit",
        description: "Process media with ffmpeg. Cut, crop, resize, filter. Use analyze_video/analyze_audio for intelligent timestamps. Extract only what you need.",
        exit_criteria: "All assets are processed and ready for composition.",
        next_action: "Call workflow_next() when editing is complete."
      },
      4: {
        name: "compose",
        description: "Build the reel in Remotion as React components. Layer text, transitions, effects. Render to out/ directory.",
        exit_criteria: "Video is rendered and exists in out/ directory.",
        next_action: "Call submit_for_quality(video_path, intent) to enter quality check."
      },
      5: {
        name: "quality",
        description: "Quality check phase. Your video is reviewed for intent match and professional quality.",
        exit_criteria: "Both intent check and expert review pass.",
        next_action: "Call submit_for_virality(video_path) to get final approval."
      },
      6: {
        name: "virality",
        description: "Final virality assessment. Does this reel have what it takes to go viral?",
        exit_criteria: "Virality check passes.",
        next_action: "Call finish(message) to complete the workflow."
      }
    },

    tool_summary: {
      workflow_status: "Check current state and get guidance",
      workflow_next: "Advance one step (steps 1-3 only)",
      workflow_back: "Return to a previous step (target: 1-4 only)",
      submit_for_quality: "Submit video for quality review (only from step 4)",
      submit_for_virality: "Submit video for virality check (only from step 5)",
      finish: "Complete the workflow (only from step 6)"
    }
  }
}
```

**Returns (workflow already exists, force=false)**:

```typescript
{
  error: "workflow_already_exists",
  current_step: number,
  step_name: string,
  message: "A workflow is already in progress. Use workflow_status() to check current state, or call workflow_start(force=true) to reset and start fresh.",
  action_required: "Either continue existing workflow or call workflow_start with force=true"
}
```

---

### 2. `workflow_status`

**Purpose**: Check current state and get guidance on available actions.

**Args**: None

**Returns (if workflow started and NOT locked)**:

```typescript
{
  current_step: number,        // 1-6
  step_name: string,           // "ideate", "gather", "edit", "compose", "quality", "virality"
  video_path: string | null,   // Path of quality-approved video (set when quality passes)
  quality_approved_hash: string | null,  // Hash of video that passed quality check
  submitted_hashes_count: number,        // How many unique videos have been submitted
  is_locked: false,

  // Guidance for current step
  current_step_guidance: {
    description: string,       // What to do in this step
    exit_criteria: string,     // When you can move on
    next_action: string        // What tool to call next
  },

  // What's coming next
  next_step_preview: {
    step: number,
    name: string,
    description: string
  } | null,  // null if at step 6

  available_actions: string[], // What tools can be called now

  history: Array<{             // Audit trail
    from: string,
    to: string,
    timestamp: string,
    reason?: string
  }>
}
```

**Returns (if workflow is locked/completed)**:

```typescript
{
  current_step: 6,
  step_name: "virality",
  video_path: string,
  quality_approved_hash: string,
  submitted_hashes_count: number,
  is_locked: true,

  current_step_guidance: {
    description: "Workflow complete.",
    exit_criteria: "N/A - workflow is finished.",
    next_action: "No actions available. Workflow is locked."
  },

  next_step_preview: null,
  available_actions: [],  // Empty - nothing can be done

  completion_info: {
    message: string,       // The finish message
    completed_at: string   // ISO timestamp
  },

  history: Array<{...}>
}
```

**Returns (if workflow NOT started)**:

→ See "Workflow Not Started Error" above.

---

### 3. `workflow_next`

**Purpose**: Move forward exactly ONE step (for steps 1-3 only).

**Args**:

```typescript
{
  reason?: string  // Optional: why moving to next step
}
```

**Rules**:

- Only works when current step is 1, 2, or 3
- Can only advance by ONE step
- Cannot be called from step 4 (must use `submit_for_quality` to proceed)
- Cannot be called from steps 5 or 6

**Returns (success)**:

```typescript
{
  previous_step: number,
  previous_step_name: string,
  current_step: number,
  current_step_name: string,
  current_step_guidance: {
    description: string,
    exit_criteria: string,
    next_action: string
  }
}
```

**Returns (called from step 4)**:

```typescript
{
  error: "invalid_transition",
  current_step: 4,
  step_name: "compose",
  message: "Cannot use workflow_next from step 4. You must submit your rendered video for quality review.",
  action_required: "Call submit_for_quality(video_path, intent) to proceed to quality check."
}
```

**Returns (called from step 5 or 6)**:

```typescript
{
  error: "invalid_transition",
  current_step: number,
  step_name: string,
  message: "workflow_next is only available for steps 1-3. Use the appropriate submission tool for your current step.",
  action_required: string  // Contextual guidance based on current step
}
```

**Returns (workflow not started)**:

→ See "Workflow Not Started Error" above.

**Returns (workflow locked)**:

→ See "Workflow Locked Error" above.

---

### 4. `workflow_back`

**Purpose**: Go back to any previous step (1-4 only).

**Args**:

```typescript
{
  target_step: 1 | 2 | 3 | 4,  // Must be less than current step
  reason: string               // Required: why going back
}
```

**Rules**:

- Cannot be called from step 1 (nothing to go back to)
- Can go back from steps 2, 3, 4, 5, or 6
- Target must be steps 1-4 only
- Target must be less than current step
- **Cannot target step 5**: If virality (step 6) fails, it means the concept/execution isn't viral-worthy—this is a creative problem, not a quality problem. You must go back to ideate (1), gather (2), edit (3), or compose (4) to make substantive changes. Re-running quality check won't make unviral content viral.

**Returns (success)**:

```typescript
{
  previous_step: number,
  previous_step_name: string,
  current_step: number,
  current_step_name: string,
  current_step_guidance: {
    description: string,
    exit_criteria: string,
    next_action: string
  }
}
```

**Returns (called from step 1)**:

```typescript
{
  error: "invalid_transition",
  current_step: 1,
  step_name: "ideate",
  message: "Cannot go back from step 1. This is the first step.",
  action_required: "Continue with ideation or call workflow_next() when ready."
}
```

**Returns (target_step >= current_step)**:

```typescript
{
  error: "invalid_target",
  current_step: number,
  step_name: string,
  target_step: number,
  message: "Target step must be less than current step. You are at step {current_step} and cannot go back to step {target_step}.",
  action_required: "Specify a target_step less than {current_step}."
}
```

**Returns (target_step is 5 or 6)**:

```typescript
{
  error: "invalid_target",
  target_step: number,
  message: "Cannot target step 5 or 6. These are verification gates, not creative steps. You must go back to steps 1-4 to make substantive changes.",
  valid_targets: [1, 2, 3, 4],
  action_required: "Choose a target from steps 1-4."
}
```

**Returns (workflow not started)**:

→ See "Workflow Not Started Error" above.

**Returns (workflow locked)**:

→ See "Workflow Locked Error" above.

---

### 5. `submit_for_quality`

**Purpose**: Submit rendered video for quality check. This is the ONLY way to enter step 5.

**Args**:

```typescript
{
  video_path: string,  // Path to the rendered video
  intent: string       // What you intended to create (for intent verification)
}
```

**Rules**:

- Only callable from step 4 (compose)
- Validates video exists and is a valid video file (checks headers/magic bytes)
- **Validates video is unique**: Computes hash of video file. If hash exists in the set of previously submitted hashes, REJECTS with error. You cannot resubmit ANY previously submitted video—you must make changes and re-render.

**Behavior**:

1. Validate video file exists
2. Validate video is actually a video (not corrupted/wrong format)
3. Compute video hash and check if it exists in `submitted_hashes` set
4. If hash exists in set: REJECT immediately (prevents resubmitting ANY previous video, not just the last one)
5. **Add hash to `submitted_hashes` set** (regardless of whether checks pass or fail—prevents resubmitting any failed video)
6. Upload to Gemini
7. Run **Intent Verification** (compare against provided intent)
8. Run **Expert Review** (professional video editor persona)
9. If both checks pass: store hash as `quality_approved_hash`
10. Return combined feedback

**Returns (success - both checks pass)**:

```typescript
{
  current_step: 5,
  step_name: "quality",
  video_path: string,
  quality_approved_hash: string,  // This video is now approved for virality check
  submitted_hashes_count: number,
  intent_check: {
    passed: true,
    feedback: string
  },
  expert_review: {
    passed: true,
    feedback: string
  },
  next_action: "Both checks passed! Call submit_for_virality(video_path) to get final virality assessment."
}
```

**Returns (failure - one or both checks fail)**:

```typescript
{
  current_step: 4,
  step_name: "compose",
  video_path: string,
  video_hash: string,  // Hash of this video (added to submitted set)
  submitted_hashes_count: number,  // Total unique videos submitted so far
  intent_check: {
    passed: boolean,
    feedback: string
  },
  expert_review: {
    passed: boolean,
    feedback: string
  },
  next_action: "One or more checks failed. Review the feedback above, fix the issues, re-render your video, then call submit_for_quality again. Use workflow_back(target_step, reason) ONLY if you need to return to an earlier step (edit, gather, or ideate)."
}
```

**Returns (previously submitted video)**:

```typescript
{
  error: "video_already_submitted",
  current_step: 4,
  step_name: "compose",
  video_path: string,
  video_hash: string,
  submitted_hashes_count: number,
  message: "This video has already been submitted before. You cannot resubmit ANY previously submitted video. You must make changes to your Remotion code and re-render to create a genuinely new video.",
  action_required: "Modify your composition, run 'npx remotion render' to create a new video, then call submit_for_quality with the new video."
}
```

**Returns (video validation failure)**:

```typescript
{
  error: "video_not_found" | "invalid_video_file" | "corrupted_video",
  current_step: 4,
  step_name: "compose",
  video_path: string,
  message: string,  // Detailed error description
  action_required: "Fix the video issue and call submit_for_quality again, OR call workflow_back to return to an earlier step."
}
```

**Returns (not at step 4)**:

```typescript
{
  error: "invalid_step",
  current_step: number,
  step_name: string,
  message: "submit_for_quality can only be called from step 4 (compose). You are currently at step {current_step} ({step_name}).",
  action_required: string  // Contextual guidance
}
```

**Returns (workflow not started)**:

→ See "Workflow Not Started Error" above.

**Returns (workflow locked)**:

→ See "Workflow Locked Error" above.

---

### 6. `submit_for_virality`

**Purpose**: Submit video for final virality assessment. This is the ONLY way to enter step 6.

**Args**:

```typescript
{
  video_path: string; // Path to the rendered video
}
```

**Rules**:

- Only callable from step 5 (quality)
- Video must match `quality_approved_hash` (prevents bait-and-switch)

**Behavior**:

1. Compute hash of provided video
2. Compare against `quality_approved_hash`
3. If mismatch: REJECT (cannot submit different video without re-passing quality)
4. Run virality assessment (Gen-Z energy vibe check)
5. Return result

**Returns (pass)**:

```typescript
{
  current_step: 6,
  step_name: "virality",
  video_path: string,
  virality_check: {
    passed: true,
    feedback: string
  },
  next_action: "🎉 Congratulations! Your reel has been approved and is ready to go viral! Call finish(message) with a summary of what you created to complete the workflow."
}
```

**Returns (fail)**:

```typescript
{
  current_step: 5,
  step_name: "quality",
  video_path: string,
  virality_check: {
    passed: false,
    feedback: string
  },
  next_action: "Virality check failed. Review the feedback and use workflow_back(target_step, reason) to return to an earlier step. You must target steps 1-4 (ideate, gather, edit, or compose) to make substantive changes."
}
```

**Returns (video hash mismatch)**:

```typescript
{
  error: "video_hash_mismatch",
  current_step: 5,
  step_name: "quality",
  quality_approved_hash: string,
  quality_approved_video_path: string,
  received_video_path: string,
  received_hash: string,
  message: "This video does not match the one that passed quality check. You cannot submit a different video for virality without it passing quality first.",
  action_required: "Either submit the original quality-approved video, OR use workflow_back(4, reason) to return to compose, then submit_for_quality with the new video."
}
```

**Returns (not at step 5)**:

```typescript
{
  error: "invalid_step",
  current_step: number,
  step_name: string,
  message: "submit_for_virality can only be called from step 5 (quality). You are currently at step {current_step} ({step_name}).",
  action_required: string  // Contextual guidance
}
```

**Returns (workflow not started)**:

→ See "Workflow Not Started Error" above.

**Returns (workflow locked)**:

→ See "Workflow Locked Error" above.

---

### 7. `finish`

**Purpose**: Complete the workflow and lock it.

**Args**:

```typescript
{
  message: string; // Summary of what was created, creative decisions made, etc.
}
```

**Rules**:

- Only callable from step 6 (virality passed)
- Locks the workflow permanently
- No further state changes allowed after this

**Behavior**:

1. Mark workflow as locked
2. Record completion timestamp
3. Store final message

**Returns (success)**:

```typescript
{
  status: "completed",
  message: string,  // The message you provided
  video_path: string,
  completed_at: string,  // ISO timestamp
  workflow_locked: true,

  final_message: "Workflow complete. This workflow is now locked. No further changes can be made. Stop working on this reel—it's done! 🎉"
}
```

**Returns (not at step 6)**:

```typescript
{
  error: "invalid_step",
  current_step: number,
  step_name: string,
  message: "finish can only be called from step 6 (virality). You are currently at step {current_step} ({step_name}).",
  action_required: string  // Contextual guidance based on current step
}
```

**Returns (workflow not started)**:

→ See "Workflow Not Started Error" above.

**Returns (workflow already locked)**:

```typescript
{
  error: "workflow_already_complete",
  message: "This workflow is already complete.",
  completed_at: string,
  video_path: string,
  original_message: string  // The original finish message
}
```

---

## State Diagram

```
                                      workflow_start()
                                            │
                                            ▼
        ┌───────┐  next   ┌────────┐  next   ┌──────┐   next   ┌─────────┐
        │   1   │────────▶│   2    │────────▶│  3   │─────────▶│    4    │
        │IDEATE │         │ GATHER │         │ EDIT │          │ COMPOSE │
        └───────┘         └────────┘         └──────┘          └────┬────┘
            ▲                 ▲                  ▲                  │
            │                 │                  │                  │
            │                 │                  │    submit_for_quality
            │                 │                  │                  │
            │                 │                  │                  ▼
            │                 │                  │        ┌──────────────────┐
            │                 │                  │        │  QUALITY CHECK   │
            │                 │                  │        │ (intent + expert)│
            │                 │                  │        └────────┬─────────┘
            │                 │                  │                 │
            │                 │                  │           ┌─────┴─────┐
            │                 │                  │           │           │
            │                 │                  │         pass        fail
            │                 │                  │           │           │
            │                 │                  │           ▼           │
            │                 │                  │      ┌─────────┐      │
            │                 │                  │      │    5    │      │
            │                 │                  │      │ QUALITY │      │
            │                 │                  │      └────┬────┘      │
            │                 │                  │           │           │
            │                 │                  │  submit_for_virality  │
            │                 │                  │           │           │
            │                 │                  │           ▼           │
            │                 │                  │  ┌──────────────────┐ │
            │                 │                  │  │  VIRALITY CHECK  │ │
            │                 │                  │  │  (vibe check)    │ │
            │                 │                  │  └────────┬─────────┘ │
            │                 │                  │           │           │
            │                 │                  │     ┌─────┴─────┐     │
            │                 │                  │     │           │     │
            │                 │                  │   pass        fail    │
            │                 │                  │     │           │     │
            │                 │                  │     ▼           │     │
            │                 │                  │ ┌─────────┐     │     │
            │                 │                  │ │    6    │     │     │
            │                 │                  │ │VIRALITY │     │     │
            │                 │                  │ └────┬────┘     │     │
            │                 │                  │      │          │     │
            │◀────────────────┴──────────────────┴──────┼──────────┘     │
            │                                           │                │
            │            workflow_back(1-4)             │                │
            │                                           │                │
            │      ┌────────────────────────────────────┘                │
            │      │                                                     │
            │      │  finish(message)                                    │
            │      │                                                     │
            │      ▼                                                     │
            │ ┌───────────┐                                              │
            │ │  LOCKED   │                                              │
            │ │  (done)   │                                              │
            │ └───────────┘                                              │
            │                                                            │
            │                    ┌───────────────────────────────────────┘
            │                    │
            │                    │  Quality fail: stays at step 4
            │                    │  (fix code, re-render, resubmit)
            │                    │
            └────────────────────┴─── workflow_back (if need earlier step)
```

**Key Points:**

- **Quality fail** → Stays at step 4. Fix and resubmit, or use `workflow_back` for earlier steps.
- **Virality fail** → Stays at step 5. MUST use `workflow_back(1-4)` to make changes.
- `workflow_back` can only target steps 1-4 (creative steps, not verification gates).

---

## Why workflow_back Cannot Target Step 5

When `submit_for_virality` fails (step 6 rejected), you might wonder: "Why can't I go back to step 5?"

**Answer**: Step 5 (quality) is a **gate**, not a creative step. Quality checks technical execution—timing, sync, polish, readability. If your video passed quality but failed virality, the problem isn't technical quality. The problem is:

- The concept isn't compelling
- The hook doesn't grab attention
- The content isn't share-worthy
- The vibe is off

These are **creative problems** that require going back to:

- **Step 1 (ideate)**: Rethink the concept entirely
- **Step 2 (gather)**: Get different/better assets
- **Step 3 (edit)**: Reprocess with different approach
- **Step 4 (compose)**: Rebuild with different structure/timing

Re-running quality check won't make boring content exciting. You must make substantive changes.

---

## Tool Access Note

The agent still has access to `analyze_video` and `analyze_audio` tools for general media analysis (e.g., finding good clips from downloaded videos, identifying beat drops, etc.). However, these tools **cannot substitute** for the workflow gates:

- `analyze_video` can help you understand content, but only `submit_for_quality` can approve your reel
- Calling `analyze_video` on your rendered reel does NOT count as passing quality check
- You MUST use the workflow tools to progress through the creation loop

The workflow tools wrap and formalize the verification process with specific prompts, personas, and pass/fail criteria that cannot be bypassed.

---

## Available Actions by Step

| Step   | Name     | Available Tools                                           |
| ------ | -------- | --------------------------------------------------------- |
| 1      | ideate   | `workflow_status`, `workflow_next`                        |
| 2      | gather   | `workflow_status`, `workflow_next`, `workflow_back`       |
| 3      | edit     | `workflow_status`, `workflow_next`, `workflow_back`       |
| 4      | compose  | `workflow_status`, `workflow_back`, `submit_for_quality`  |
| 5      | quality  | `workflow_status`, `workflow_back`, `submit_for_virality` |
| 6      | virality | `workflow_status`, `workflow_back`, `finish`              |
| locked | (done)   | `workflow_status`                                         |
