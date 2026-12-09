// Precisa ser o PRIMEIRO import do main.ts: o vue-router reescreve o fragmento
// da URL (#token=... vira #/token=...) assim que é carregado, e o token se
// perderia antes de initAuth rodar.
import { initAuth } from "./auth";

initAuth();
