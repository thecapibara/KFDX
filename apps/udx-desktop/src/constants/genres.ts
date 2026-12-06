export interface SortFilter {
  id: string;
  label: string;
}

export interface GenreItem {
  id: string;
  label: string;
}

export const SORT_FILTERS: SortFilter[] = [
  { id: "last", label: "Останні надходження" },
  { id: "popular", label: "За рейтингом / IMDb 7.5+" },
];

const COMMON_GENRES: GenreItem[] = [
  { id: "action", label: "Бойовики" },
  { id: "comedy", label: "Комедії" },
  { id: "drama", label: "Драми" },
  { id: "fiction", label: "Фантастика" },
  { id: "thriller", label: "Трилери" },
  { id: "horror", label: "Жахи" },
  { id: "detective", label: "Детективи" },
  { id: "adventures", label: "Пригоди" },
  { id: "fantasy", label: "Фентезі" },
  { id: "crime", label: "Кримінал" },
  { id: "family", label: "Сімейні" },
  { id: "melodrama", label: "Романтика / Мелодрами" },
  { id: "military", label: "Військові" },
  { id: "biographical", label: "Біографічні" },
  { id: "historical", label: "Історичні" },
  { id: "documentary", label: "Документальні" },
  { id: "sport", label: "Спортивні" },
  { id: "musical", label: "Музика" },
  { id: "western", label: "Вестерни" },
];

export const CATEGORY_GENRES: Record<string, GenreItem[]> = {
  new: [
    { id: "films", label: "Фільми" },
    { id: "series", label: "Серіали" },
    { id: "cartoons", label: "Мультфільми" },
    { id: "animation", label: "Аніме" },
  ],
  films: COMMON_GENRES,
  series: [...COMMON_GENRES, { id: "miniseries", label: "Міні-серіали" }],
  cartoons: [
    { id: "cartoon_films", label: "Мультфільми" },
    { id: "cartoon_series", label: "Мультсеріали" },
    { id: "family", label: "Сімейні" },
    { id: "comedy", label: "Комедії" },
    { id: "adventures", label: "Пригоди" },
    { id: "fantasy", label: "Фентезі" },
    { id: "fiction", label: "Фантастика" },
    { id: "action", label: "Бойовики" },
    { id: "drama", label: "Драми" },
    { id: "detective", label: "Детективи" },
    { id: "musical", label: "Музика" },
  ],
  animation: [
    { id: "action", label: "Бойовики" },
    { id: "comedy", label: "Комедії" },
    { id: "drama", label: "Драми" },
    { id: "fantasy", label: "Фентезі" },
    { id: "fiction", label: "Фантастика" },
    { id: "adventures", label: "Пригоди" },
    { id: "melodrama", label: "Романтика" },
    { id: "thriller", label: "Трилери" },
    { id: "horror", label: "Жахи" },
    { id: "detective", label: "Детективи" },
    { id: "historical", label: "Історичні" },
  ],
};
