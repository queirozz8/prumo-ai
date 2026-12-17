import type { Config } from "../../config/config.js";

export interface Track {
  title: string;
  artist: string;
  album: string;
  genre: string;
}

export interface Classification {
  label: "phonk" | "unknown";
  confidence: "high" | "medium" | "low";
}

const lower = (value: string) => value.trim().toLowerCase();

// Só há evidência em metadados ou nas listas do usuário. Sem isso, "unknown".
export function classify(track: Track | null, config: Config): Classification {
  const unknown: Classification = { label: "unknown", confidence: "low" };
  if (!track) return unknown;
  const { phonkKeywords, phonkArtists, phonkTracks } = config.media.classification;
  // O playerctl junta vários artistas com ", ".
  const artists = [track.artist, ...track.artist.split(", ")].map(lower);
  if (
    lower(track.genre).includes("phonk") ||
    phonkTracks.map(lower).includes(lower(track.title)) ||
    phonkArtists.map(lower).some((artist) => artists.includes(artist))
  ) {
    return { label: "phonk", confidence: "high" };
  }
  const text = lower(`${track.title} ${track.artist} ${track.album}`);
  const keyword = phonkKeywords.some((word) => text.includes(lower(word)));
  return keyword ? { label: "phonk", confidence: "medium" } : unknown;
}
