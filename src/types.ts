export type Row = { id: string; speaker: number | null; text: string; zh: string; language: string; time: string; pending?: boolean; mine?: boolean; error?: string };
export type Reply = { tone: string; zh: string; text: string; language: string };
export type Config = { claude: boolean; deepgram: boolean; realtime: boolean; tts?: boolean; authRequired: boolean };
export type Mode = 'speakers' | 'instant';
