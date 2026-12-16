/** The words that carry no subject, French and English: articles, prepositions, pronouns, conjunctions,
 *  forms of « être » and « be », and what an elision leaves (« l'offre », « it's »). */
export const FUNCTION_WORDS = new Set(
  (
    "le la les l un une des du de d à au aux en et ou où par pour sur sous dans avec sans chez vers entre ce cet cette ces c mon ma mes ton ta tes son sa ses " +
    "notre nos votre vos leur leurs je j tu t il ils elle elles on nous vous me m te se s y ne n pas que qu qui quoi dont si ni or mais donc car est sont être " +
    "a an the of to in on at by for from with without and nor but as is are be this that these those my your his her its our their i you he she it we they them us not if than"
  ).split(" "),
);
