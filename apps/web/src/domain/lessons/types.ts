export type Section = {
  id: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
  table?: { head: string[]; rows: string[][] };
};
export type Lesson = {
  id: string;
  title: string;
  intro: string;
  sections: Section[];
  quiz: {
    question: string;
    options: string[];
    correct: number;
    explanation: string;
  };
};
