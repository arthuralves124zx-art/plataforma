import { QuestionSolve } from "@/components/questions/question-solve";

export const metadata = { title: "Resolver questão" };

export default async function QuestionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <QuestionSolve id={id} />;
}
