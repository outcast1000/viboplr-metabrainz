// Trimmed from real ListenBrainz answers (2026-12-31).
const BLACK = "35cbb45d-0b40-415e-9301-f43fec4e1497";
const BUS = "9376503e-afec-4243-80d1-66b9580239c5";

const acr = [{ index: 0, artist_credit_arg: "Pearl Jam", recording_arg: "Black", artist_credit_name: "Pearl Jam", release_name: "Ten", recording_name: "Black", recording_mbid: BLACK }];

const busSearch = [
  { recording_name: "Kiss Me on the Bus (studio demo)", recording_mbid: "c324f7de-b91b-49ed-a09b-aa45f2ccf9ac", artist_credit_name: "The Replacements" },
  { recording_name: "Kiss Me on the Bus", recording_mbid: BUS, artist_credit_name: "The Replacements" },
];

const coversFirst = [
  { recording_name: "Bastards of Young (Replacements)", recording_mbid: "cover-1", artist_credit_name: "Jack Cookson" },
  { recording_name: "Bastards of Young", recording_mbid: "cover-2", artist_credit_name: "Somebody Else" },
  { recording_name: "Bastards of Young", recording_mbid: "right", artist_credit_name: "The Replacements" },
];

const similar = [
  { recording_mbid: "2", recording_name: "Come as You Are", artist_credit_name: "Nirvana", release_name: "Nevermind", score: 314 },
  { recording_mbid: "1", recording_name: "Black Hole Sun", artist_credit_name: "Soundgarden", release_name: "Superunknown", score: 628 },
  { recording_mbid: "3", recording_name: "Black Hole Sun (Remastered 2014)", artist_credit_name: "Soundgarden", release_name: "Superunknown", score: 100 },
  { recording_mbid: "4", recording_name: "Black (Remastered)", artist_credit_name: "Pearl Jam", release_name: "Ten", score: 90 },
];

const tags = {
  [BLACK]: {
    tag: {
      artist: [
        { count: 1, tag: "bridge" },
        { count: 19, genre_mbid: "g1", tag: "alternative rock" },
        { count: 32, genre_mbid: "g2", tag: "grunge" },
        { count: 1, genre_mbid: "g3", tag: "art rock" },
        { count: 7, tag: "seattle" },
      ],
      recording: [
        { count: 1, tag: "sad" },
        { count: 9, genre_mbid: "g1", tag: "alternative rock" },
        { count: 18, genre_mbid: "g2", tag: "grunge" },
      ],
      release_group: [
        { count: 5, genre_mbid: "g2", tag: "Grunge" },
        { count: 3, genre_mbid: "g4", tag: "hard rock" },
      ],
    },
  },
};

module.exports = { BLACK, BUS, acr, busSearch, coversFirst, similar, tags };
