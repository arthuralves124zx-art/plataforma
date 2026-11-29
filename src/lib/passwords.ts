import { hash } from "@node-rs/argon2";

/** Parâmetros explícitos para que hashes novos e o hash dummy tenham o mesmo custo. */
export const ARGON2_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** Hash argon2id válido com exatamente os mesmos parâmetros de ARGON2_OPTIONS. */
export const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$80lWA8oTS0eBDwalItrlfw$bG7MEhC1M7TYSywdqP1LxKK7u6LSWWt6a34ReZQ0qJc";

export function hashPassword(password: string) {
  return hash(password, ARGON2_OPTIONS);
}
