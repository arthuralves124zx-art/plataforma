import { QuestionBank } from "@/components/questions/question-bank";

export const metadata = { title: "Caderno de erros" };

export default function WrongQuestionsPage() {
  return <QuestionBank mode="wrong" />;
}
