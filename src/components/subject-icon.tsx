import {
  Atom, Sigma, Layers3, Calculator, Compass, Lightbulb, Magnet, Thermometer,
  Waves, Triangle, FunctionSquare, BookOpen, Sparkles, Zap, Box,
  FlaskConical, Dna, Landmark, Languages, PenLine,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const icons: Record<string, LucideIcon> = {
  Atom, Sigma, Layers3, Calculator, Compass, Lightbulb, Magnet, Thermometer,
  Waves, Triangle, FunctionSquare, BookOpen, Sparkles, Zap, Box,
  FlaskConical, Dna, Landmark, Languages, PenLine,
};

export function SubjectIcon({ name, className }: { name: string; className?: string }) {
  const Icon = icons[name] ?? BookOpen;
  return <Icon className={className} strokeWidth={1.8} />;
}
