/** One Songsterr version of a song, shown as an outbound link. */
export interface SongsterrVersion {
  songId: number;
  title: string;
  artist: string;
  url: string;
  guitar: boolean;
  bass: boolean;
}

export interface SongsterrVersions {
  versions: SongsterrVersion[];
}
