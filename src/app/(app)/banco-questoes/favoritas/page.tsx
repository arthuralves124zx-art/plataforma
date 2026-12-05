import { QuestionBank } from "@/components/questions/question-bank";

export const metadata = { title: "Questões favoritas" };

export default function FavoriteQuestionsPage() {
  return <QuestionBank mode="favorites" />;
}
