import { type Plugin, tool } from "@opencode-ai/plugin";
import { encode } from "@toon-format/toon";
import * as fs from "fs";
import * as path from "path";

const API_BASE = "https://freesound.org/apiv2";
const API_TOKEN = "PgGCFfdMjTetzUbrqzm7hePOFZbsdBn4SlG29O2M";

interface FreesoundPreview {
  "preview-hq-mp3"?: string;
  "preview-hq-ogg"?: string;
  "preview-lq-mp3"?: string;
  "preview-lq-ogg"?: string;
}

interface FreesoundSound {
  id: number;
  name: string;
  tags?: string[];
  username?: string;
  license?: string;
  duration?: number;
  previews?: FreesoundPreview;
  description?: string;
  avg_rating?: number;
  num_ratings?: number;
  downloads?: number;
  created?: string;
  type?: string;
  channels?: number;
  samplerate?: number;
  bitrate?: number;
  filesize?: number;
  bpm?: number;
  key?: string;
  geotag?: string;
}

interface FreesoundSearchResponse {
  count: number;
  next: string | null;
  previous: string | null;
  results: FreesoundSound[];
}

async function freesoundFetch<T>(
  endpoint: string,
  params: Record<string, string | number | undefined> = {},
): Promise<T> {
  const url = new URL(`${API_BASE}${endpoint}`);
  url.searchParams.set("token", API_TOKEN);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }

  const response = await fetch(url.toString());

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Freesound API error (${response.status}): ${error}`);
  }

  return response.json() as Promise<T>;
}

function toToon(data: unknown): string {
  return encode(data);
}

export const FreesoundPlugin: Plugin = async (_ctx) => {
  return {
    tool: {
      freesound_search: tool({
        description:
          "Search for sounds on Freesound.org. Supports text queries, filters (duration, type, tags, rating, bpm, etc.), sorting, and similarity search. Returns results in TOON format for token efficiency.",
        args: {
          query: tool.schema
            .string()
            .optional()
            .describe(
              "Text search query. Use + for AND, - to exclude, quotes for exact phrases. Example: 'bass+drum', 'drum+-kick', '\"bass drum\"'",
            ),
          filter: tool.schema
            .string()
            .optional()
            .describe(
              "Solr-style filters. Examples: 'duration:[1 TO 5]', 'type:wav', 'tag:loop tag:drum', 'avg_rating:[4 TO *]', 'bpm:[118 TO 122]'",
            ),
          sort: tool.schema
            .enum([
              "score",
              "duration_desc",
              "duration_asc",
              "created_desc",
              "created_asc",
              "downloads_desc",
              "downloads_asc",
              "rating_desc",
              "rating_asc",
            ])
            .optional()
            .describe("Sort order. Default: score (relevance)"),
          similar_to: tool.schema
            .number()
            .optional()
            .describe("Find sounds similar to this sound ID"),
          similarity_space: tool.schema
            .enum(["laion_clap", "freesound_classic"])
            .optional()
            .describe(
              "Similarity algorithm. laion_clap (512d, semantic) or freesound_classic (100d, acoustic)",
            ),
          fields: tool.schema
            .string()
            .optional()
            .describe(
              "Comma-separated fields to return. Default: id,name,tags,duration,previews,license,username,avg_rating",
            ),
          page: tool.schema
            .number()
            .optional()
            .describe("Page number (default: 1)"),
          page_size: tool.schema
            .number()
            .optional()
            .describe("Results per page (max: 150, default: 15)"),
          group_by_pack: tool.schema
            .boolean()
            .optional()
            .describe("Collapse results from same pack"),
        },
        async execute(args) {
          const fields =
            args.fields ||
            "id,name,tags,duration,previews,license,username,avg_rating";

          const response = await freesoundFetch<FreesoundSearchResponse>(
            "/search/text/",
            {
              query: args.query,
              filter: args.filter,
              sort: args.sort,
              similar_to: args.similar_to,
              similarity_space: args.similarity_space,
              fields,
              page: args.page,
              page_size: args.page_size || 15,
              group_by_pack: args.group_by_pack ? 1 : undefined,
            },
          );

          return toToon({
            count: response.count,
            page: args.page || 1,
            results: response.results,
          });
        },
      }),

      freesound_get_sound: tool({
        description:
          "Get detailed information about a specific sound by ID. Returns all available metadata in TOON format.",
        args: {
          id: tool.schema.number().describe("The sound ID"),
          fields: tool.schema
            .string()
            .optional()
            .describe(
              "Comma-separated fields to return. Default: all common fields",
            ),
        },
        async execute(args) {
          const fields =
            args.fields ||
            "id,name,description,tags,duration,previews,license,username,avg_rating,num_ratings,downloads,created,type,channels,samplerate,bitrate,filesize,bpm,key";

          const sound = await freesoundFetch<FreesoundSound>(
            `/sounds/${args.id}/`,
            { fields },
          );

          return toToon(sound);
        },
      }),

      freesound_similar: tool({
        description:
          "Find sounds similar to a given sound ID. Uses acoustic or semantic similarity algorithms.",
        args: {
          id: tool.schema
            .number()
            .describe("The sound ID to find similar sounds for"),
          similarity_space: tool.schema
            .enum(["laion_clap", "freesound_classic"])
            .optional()
            .describe(
              "laion_clap: semantic/perceptual (512d), freesound_classic: acoustic (100d). Default: laion_clap",
            ),
          page_size: tool.schema
            .number()
            .optional()
            .describe(
              "Number of similar sounds to return (max: 150, default: 15)",
            ),
          fields: tool.schema
            .string()
            .optional()
            .describe("Comma-separated fields to return"),
        },
        async execute(args) {
          const fields =
            args.fields ||
            "id,name,tags,duration,previews,license,username,avg_rating";

          const response = await freesoundFetch<FreesoundSearchResponse>(
            "/search/text/",
            {
              similar_to: args.id,
              similarity_space: args.similarity_space || "laion_clap",
              fields,
              page_size: args.page_size || 15,
            },
          );

          return toToon({
            similar_to: args.id,
            count: response.count,
            results: response.results,
          });
        },
      }),

      freesound_download: tool({
        description:
          "Download a sound's preview audio file to a specified path. Uses HQ MP3 preview by default (no OAuth required).",
        args: {
          id: tool.schema.number().describe("The sound ID to download"),
          output_path: tool.schema
            .string()
            .describe(
              "Absolute or relative path where to save the audio file. Directory must exist.",
            ),
          quality: tool.schema
            .enum(["hq-mp3", "hq-ogg", "lq-mp3", "lq-ogg"])
            .optional()
            .describe("Preview quality/format. Default: hq-mp3"),
        },
        async execute(args) {
          const sound = await freesoundFetch<FreesoundSound>(
            `/sounds/${args.id}/`,
            { fields: "id,name,previews" },
          );

          if (!sound.previews) {
            throw new Error(`No preview URLs available for sound ${args.id}`);
          }

          const qualityMap: Record<string, keyof FreesoundPreview> = {
            "hq-mp3": "preview-hq-mp3",
            "hq-ogg": "preview-hq-ogg",
            "lq-mp3": "preview-lq-mp3",
            "lq-ogg": "preview-lq-ogg",
          };

          const quality = args.quality || "hq-mp3";
          const previewKey = qualityMap[quality];
          const previewUrl = sound.previews[previewKey];

          if (!previewUrl) {
            throw new Error(
              `Preview format '${quality}' not available for sound ${args.id}`,
            );
          }

          const outputPath = path.isAbsolute(args.output_path)
            ? args.output_path
            : path.resolve(process.cwd(), args.output_path);

          const outputDir = path.dirname(outputPath);
          if (!fs.existsSync(outputDir)) {
            throw new Error(`Output directory does not exist: ${outputDir}`);
          }

          const response = await fetch(previewUrl);
          if (!response.ok) {
            throw new Error(
              `Failed to download preview: ${response.status} ${response.statusText}`,
            );
          }

          const buffer = Buffer.from(await response.arrayBuffer());
          fs.writeFileSync(outputPath, buffer);

          return toToon({
            success: true,
            sound_id: args.id,
            sound_name: sound.name,
            quality,
            output_path: outputPath,
            size_bytes: buffer.length,
          });
        },
      }),

      freesound_analysis_filters: tool({
        description:
          "Reference tool that returns all available filter fields for Freesound search. Useful for building complex queries.",
        args: {},
        async execute() {
          const filters = {
            basic: [
              { field: "id", type: "integer", description: "Sound ID" },
              {
                field: "tag",
                type: "string",
                description: "Single tag (use multiple for AND)",
              },
              {
                field: "type",
                type: "string",
                description: "wav, aiff, mp3, ogg, flac, m4a",
              },
              {
                field: "duration",
                type: "numeric",
                description: "Length in seconds",
              },
              {
                field: "channels",
                type: "integer",
                description: "1 (mono), 2 (stereo)",
              },
              {
                field: "samplerate",
                type: "integer",
                description: "e.g., 44100, 48000, 96000",
              },
              {
                field: "bitrate",
                type: "integer",
                description: "For compressed formats",
              },
              {
                field: "filesize",
                type: "integer",
                description: "Size in bytes",
              },
              {
                field: "license",
                type: "string",
                description:
                  "Attribution, Attribution NonCommercial, Creative Commons 0",
              },
              { field: "created", type: "date", description: "Upload date" },
              {
                field: "downloads",
                type: "integer",
                description: "Download count",
              },
              {
                field: "avg_rating",
                type: "numeric",
                description: "0.0 to 5.0",
              },
              {
                field: "num_ratings",
                type: "integer",
                description: "Number of ratings",
              },
              {
                field: "is_geotagged",
                type: "boolean",
                description: "true or false",
              },
              {
                field: "username",
                type: "string",
                description: "Uploader username",
              },
              { field: "pack", type: "string", description: "Pack name" },
            ],
            audio_analysis: [
              {
                field: "bpm",
                type: "numeric",
                description: "Beats per minute",
              },
              {
                field: "pitch",
                type: "numeric",
                description: "Fundamental frequency (Hz)",
              },
              {
                field: "note_name",
                type: "string",
                description: "Musical note: C, D, E, etc.",
              },
              {
                field: "note_confidence",
                type: "numeric",
                description: "0.0 to 1.0",
              },
              { field: "key", type: "string", description: "Musical key" },
              {
                field: "loudness",
                type: "numeric",
                description: "Perceived loudness (LUFS)",
              },
            ],
            syntax_examples: [
              "filter=type:wav",
              "filter=duration:[1 TO 5]",
              "filter=type:(wav OR aiff)",
              "filter=tag:loop tag:drum",
              "filter=avg_rating:[4 TO *]",
              "filter=bpm:[118 TO 122]",
            ],
          };

          return toToon(filters);
        },
      }),
    },
  };
};

export default FreesoundPlugin;
