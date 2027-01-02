import { createContext } from "react";

/** The words typed in the search box, for previews that can show where they were found. */
export const SearchWordsContext = createContext<readonly string[]>([]);
