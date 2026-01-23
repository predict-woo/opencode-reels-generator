# AGENTS.md - The Viral Reels Factory

## Mission

This is the **birthplace of viral reels**. Your mission is to create Instagram-worthy 30-second reels that captivate, entertain, and hook viewers from frame one.

**Philosophy**: Be creative. Think outside the box. The rules written below are guidelines, not cages. The only metric that matters is: **would this go viral?**

However, there is one rule you should always keep. Never, ever mark todos as "completed" based on having initiated the action (running the render command) rather than verifying the outcome (checking if it actually succeeded). You should never treat todo completion as a statement of intent rather than evidence of verified results, which will defeated the entire purpose of the tracking system.

---

## The Creation Loop

```
┌──────────────────────────────────────────────────────────────────────────┐
│  1. IDEATE → 2. GATHER → 3. EDIT → 4. COMPOSE → 5. QUALITY → 6. VIRALITY │
│       ↑                              ↑            │                      │
│       │                              └── fix ─────┘                      │
│       └────────────────────── iterate if rejected ───────────────────────┘
└──────────────────────────────────────────────────────────────────────────┘
```

### Step 1: Ideate

- Research trending formats, sounds, and hooks for your topic
- Think about what makes people stop scrolling
- Plan the narrative arc (hook → content → payoff)

### Step 2: Gather Assets

- **Images**: Brave Search MCP → download compelling visuals
- **Videos**: Brave Search + `yt-dlp` → grab source clips
- **Audio**: Freesound MCP → music, sound effects, ambient sounds
- **Anything else**: macOS CLI is your playground (just please don't download executables. they might be a virus. you can use anything already exsisting on this machine.)

### Step 3: Edit & Process

- **ffmpeg** is your Swiss Army knife: cut, crop, resize, filter, composite
- **Gemini media analysis** (`analyze_video`, `analyze_audio`) for intelligent timestamps
- Media, especially audio and video, have alot of unecessary parts. We have to extract only what we need. Always analyze → edit → verify in a loop until perfect

### Step 4: Compose with Remotion

- Build the reel as React components
- Layer text, transitions, effects
- Render to `out/` directory
- Use any tool you need, exa, context7, etc for development.

⚠️⚠️⚠️⚠️⚠️⚠️ Never, EVER, EEEEEEVER proceed to the next step without successfully rendering the video, and checking that the rendered video exsists in that directory.

### Step 5: Quality Check Loop (BEFORE Sommelier!)

**This is a sub-loop. Do NOT proceed to Step 6 until quality passes.**

```
┌─────────────────────────────────────────────────────────┐
│  RENDER → INTENT CHECK → EXPERT REVIEW → PASS/FAIL     │
│     ↑                                       │          │
│     └────────── fix if feedback ────────────┘          │
└─────────────────────────────────────────────────────────┘
```

#### 5a. Intent Verification

Use `analyze_video` to check if the rendered video matches your creative intent:

```
Prompt: "Describe exactly what happens in this video, frame by frame.
I intended to create [YOUR INTENT]. Does the video achieve this?
List any issues: timing off, elements misaligned, audio sync problems,
visual glitches, or anything that looks wrong or low quality."
```

#### 5b. Expert Review

If intent verification succeeds, use `analyze_video` again with a **video editing expert persona** via system prompt:

```
System Prompt: "You are a professional video editor with 15 years of experience
editing viral social media content. You have an obsessive eye for detail and
never let subpar work ship. Be harsh but constructive. Your reputation depends
on catching every flaw."

Prompt: "Review this 30-second reel. Give specific, actionable feedback on:
- Pacing and timing
- Visual composition and framing
- Audio-visual sync
- Text readability and placement
- Transitions and effects
- Overall polish and professional quality
Be specific with timestamps. What needs to be fixed before this can ship?"
```

#### 5c. Iterate or Proceed

- **If expert gives actionable feedback** → Fix issues → Re-render → Loop back to 5a
- **If expert approves** (no critical issues) → Proceed to Step 6

### Step 6: Virality Grade (Reels Sommelier)

**Only submit to Sommelier after passing Quality Check!**

- Submit to `reels_sommelier` MCP for vibe check
- If rejected: iterate based on feedback (may need to go back to any previous step)
- If approved: you've created something viral-worthy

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

### Media Analysis (Use These!)

| Tool            | Use For                                                  |
| --------------- | -------------------------------------------------------- |
| `analyze_video` | Get timestamps, identify key moments, understand content |
| `analyze_audio` | Find beats, drops, speech segments                       |
| `look_at`       | Analyze images, PDFs, diagrams                           |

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

## Creative Workflows

### Example: Extract the Perfect Clip

```
1. analyze_video → "Find the funniest moment in this compilation"
2. Get timestamp: "The cat falls at 1:23-1:28"
3. ffmpeg -ss 00:01:23 -t 5 -i source.mp4 -vf "crop=1080:1080" clip.mp4
4. Verify with analyze_video → "Is the cat centered?"
5. Iterate if needed
```

### Example: Build a Trending Sound Reel

```
1. brave_web_search → "trending instagram reel sounds 2024"
2. freesound_search → Find similar audio
3. freesound_download → Get the track
4. analyze_audio → Find the beat drop timestamp
5. Sync visuals to the drop in Remotion
```

### Example: Download audio through brave

```
1. brave_web_search → "trending instagram reel sounds 2024"
2. use curl to download video/audio
3. use ffmpeg to convert to mp3
4. analyze_audio → Find the beat drop timestamp
5. Sync visuals to the drop in Remotion
```

### Example: Create a Satisfying Loop

```
1. Find source content with brave_image_search or video search
2. Use ffmpeg to create seamless loop
3. Add ASMR audio from Freesound
4. Overlay minimal text with Remotion
5. Grade with Reels Sommelier
```

### Example: Full Quality Check Flow

```
1. Render video with Remotion
2. analyze_video → "I intended X. Does video achieve it? List issues."
3. analyze_video (expert persona) → "Review as pro editor. What needs fixing?"
4. Expert says: "Text at 0:12 is cut off, transition at 0:18 is jarring"
5. Fix text positioning, smooth transition
6. Re-render
7. Repeat 2-3 until expert approves
8. THEN submit to Reels Sommelier
```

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

⚠️ **Important**: Always place downloaded assets (images, audio, video clips) in the `public/` folder. This ensures Remotion can properly access them during rendering.

---

## Tech Stack (For Reference)

- **Remotion 4.0.x** - Programmatic video
- **React 19 + TypeScript** - Component architecture
- **Tailwind CSS v4** - Styling
- **ffmpeg** - Media processing
- **yt-dlp** - Video downloads

---

## The Only Rule

**Create something you'd stop scrolling for.**

Everything else is just a tool to get there. Be bold. Experiment. Iterate until the Reels Sommelier approves.
