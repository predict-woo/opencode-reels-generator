# AGENTS.md - The Viral Reels Factory

## Mission

This is the **birthplace of viral reels**. Your mission is to create Instagram-worthy 30-second reels that captivate, entertain, and hook viewers from frame one.

**Philosophy**: Be creative. Think outside the box. The only metric that matters is: **would this go viral?**

**Mobile-First**: Your reels will be watched on small phone screens while scrolling, NOT on large monitors. Always design with this in mind—text must be large enough to read on a 6-inch screen, details must be visible at small sizes, and visual hierarchy must work at mobile scale.

---

## Design Guidelines

### Canvas & Safe Zones

**Canvas**: 1080 × 1920 pixels (9:16 aspect ratio)

Instagram overlays UI elements that obscure content. Keep important elements within the safe zone:

| Edge   | Buffer | Reason                                  |
| ------ | ------ | --------------------------------------- |
| Top    | 250px  | Username, follow button                 |
| Bottom | 320px  | Caption, like/comment/share, audio info |
| Left   | 60px   | Edge clipping                           |
| Right  | 120px  | UI buttons                              |

**Effective safe zone**: ~1080 × 1420px centered area (the "central 80%")

### Text Size

- **Minimum 48-60px** for captions and subtitles
- **Larger for hooks** and key messages (70-100px+)
- When in doubt, go bigger—small text is unreadable while scrolling

### Quick Checklist

- [ ] All critical content within central 80%
- [ ] No important text in top 250px or bottom 320px
- [ ] Text is 48px minimum
- [ ] Readable at arm's length on a 6-inch phone

---

## The Workflow State Machine

Your creation process is governed by a **workflow state machine** that enforces a 6-step creation loop. You cannot skip steps or assume fixes worked without verification.

### Starting a New Reel

**Before doing anything else**, call `workflow_start()` to initialize the workflow. This will return a comprehensive guide to all 6 steps and available tools.

```
workflow_start()
```

### The 6 Steps

```
1. IDEATE → 2. GATHER → 3. EDIT → 4. COMPOSE → 5. QUALITY → 6. VIRALITY
     ↑                              ↑            │
     │                              └── fix ─────┘
     └────────────────────── iterate if rejected ─────────────────────┘
```

| Step | Name     | What to Do                                                    | How to Advance                           |
| ---- | -------- | ------------------------------------------------------------- | ---------------------------------------- |
| 1    | ideate   | Research trends, plan narrative arc (hook → content → payoff) | `workflow_next()`                        |
| 2    | gather   | Download assets: images, videos, audio to `public/`           | `workflow_next()`                        |
| 3    | edit     | Process media with ffmpeg, analyze with Gemini                | `workflow_next()`                        |
| 4    | compose  | Build reel in Remotion, render to `out/`                      | `submit_for_quality(video_path, intent)` |
| 5    | quality  | Automatic intent check + expert review                        | `submit_for_virality(video_path)`        |
| 6    | virality | Automatic virality vibe check                                 | `finish(message)`                        |

### Workflow Tools

| Tool                                     | Purpose                                       |
| ---------------------------------------- | --------------------------------------------- |
| `workflow_start()`                       | Begin a new workflow (REQUIRED first)         |
| `workflow_status()`                      | Check current step and available actions      |
| `workflow_next()`                        | Advance one step (steps 1-3 only)             |
| `workflow_back(target_step, reason)`     | Go back to fix issues (targets 1-4 only)      |
| `submit_for_quality(video_path, intent)` | Submit video for quality review (from step 4) |
| `submit_for_virality(video_path)`        | Submit for virality check (from step 5)       |
| `finish(message)`                        | Complete and lock the workflow (from step 6)  |

### Key Rules (Enforced by the System)

1. **You cannot skip steps.** The workflow tracks your state and will reject invalid transitions.

2. **You cannot resubmit the same video.** The system hashes every video you submit. If quality check fails, you MUST make changes and re-render before resubmitting.

3. **You cannot bait-and-switch at virality.** The video submitted for virality must be the same one that passed quality check.

4. **When checks fail, fix and resubmit.** Quality or virality failure keeps you at the current step. Fix the issues, re-render, and resubmit.

5. **workflow_back targets creative steps only.** You can only go back to steps 1-4. Step 5 (quality) is a gate, not a creative step—if virality fails, the problem is creative, not technical.

---

## Your Toolbox

### Asset Discovery

| Tool                 | Use For                                        |
| -------------------- | ---------------------------------------------- |
| `brave_web_search`   | Find trending content, reference reels, images |
| `brave_image_search` | Source high-quality visuals                    |
| `brave_video_search` | Find video inspiration and sources             |
| `freesound_search`   | Music, SFX, ambient audio                      |
| `freesound_download` | Get the actual audio files                     |

### Media Analysis

| Tool            | Use For                                                  |
| --------------- | -------------------------------------------------------- |
| `analyze_video` | Get timestamps, identify key moments, understand content |
| `analyze_audio` | Find beats, drops, speech segments                       |
| `look_at`       | Analyze images, PDFs, diagrams                           |

**Note**: `analyze_video` and `analyze_audio` are for **your own analysis** during editing. They do NOT substitute for the quality/virality checks—those happen automatically when you call `submit_for_quality` and `submit_for_virality`.

### Media Processing

| Tool     | Examples                                                           |
| -------- | ------------------------------------------------------------------ |
| `ffmpeg` | Cut: `ffmpeg -ss 00:00:05 -t 10 -i input.mp4 output.mp4`           |
|          | Crop: `ffmpeg -i input.mp4 -vf "crop=1080:1080" output.mp4`        |
|          | Resize: `ffmpeg -i input.mp4 -vf "scale=1080:1920" output.mp4`     |
|          | Add audio: `ffmpeg -i video.mp4 -i audio.mp3 -c:v copy output.mp4` |
| `yt-dlp` | Download: `yt-dlp -f best "URL" -o output.mp4`                     |

### Video Rendering

| Command                                           | Purpose            |
| ------------------------------------------------- | ------------------ |
| `npm run dev`                                     | Preview in browser |
| `npx remotion render [Composition] out/video.mp4` | Render final video |

---

## Project Structure

```
src/
├── index.ts          # Remotion entry point
├── index.css         # Tailwind + custom tokens
├── Root.tsx          # Composition definitions
└── [YourReel]/       # Your reel components

out/                  # Rendered videos go here
public/               # Downloaded media (images, audio, clips) - ALL assets go here!
```

**Important**: Always place downloaded assets in `public/`. Remotion needs them there during rendering.

---

## Tech Stack

- **Remotion 4.0.x** - Programmatic video
- **React 19 + TypeScript** - Component architecture
- **Tailwind CSS v4** - Styling
- **ffmpeg** - Media processing
- **yt-dlp** - Video downloads

---

## Example Workflow

```
1. workflow_start()
   → Returns comprehensive guide, sets step to 1 (ideate)

2. Research trends, plan concept
   → workflow_next() → step 2 (gather)

3. Download images, videos, audio to public/
   → workflow_next() → step 3 (edit)

4. Process with ffmpeg, analyze with Gemini
   → workflow_next() → step 4 (compose)

5. Build Remotion components, render video
   → submit_for_quality("out/video.mp4", "A fast-paced cooking reel with...")
   → Runs intent check + expert review automatically

6. If quality passes → step 5 (quality)
   → submit_for_virality("out/video.mp4")
   → Runs virality vibe check automatically

7. If virality passes → step 6 (virality)
   → finish("Created a viral cooking reel featuring...")
   → Workflow locked, you're done!
```

### Handling Failures

**Quality check fails:**

```
Current step stays at 4 (compose).
Fix the issues mentioned in feedback.
Re-render: npx remotion render [Composition] out/video.mp4
Resubmit: submit_for_quality("out/video.mp4", intent)
```

**Virality check fails:**

```
Current step stays at 5 (quality).
Use workflow_back(target_step, reason) to go back to a creative step.
Example: workflow_back(1, "Concept isn't compelling enough, need to rethink")
Make substantive changes, work through the steps again.
```

---

## The Only Rule

**Create something you'd stop scrolling for.**

The workflow ensures you can't cut corners. Trust the process, iterate until the system approves, and ship something viral.
