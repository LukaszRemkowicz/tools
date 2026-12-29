// Themes.swift: window (title and strip), sidebar, muted text, selection, divider. The page's colours are in web/style.css.
const theme = (id, title, dark, background, panel, text, selection, divider) =>
  ({ id, title, dark, background, panel, text, selection, divider });

export const THEMES = [
  theme('github', 'GitHub', false, '#FFFFFF', '#FAFAFA', '#777777', '#E8E8E8', '#E4E4E4'),
  theme('gothic', 'Gothic', false, '#FCFCFC', '#F5F5F5', '#666666', '#E6E6E6', '#E4E4E4'),
  theme('newsprint', 'Newsprint', false, '#F3F2EE', '#E9E7E1', '#5C5150', '#D9D6CD', '#D5D2C9'),
  theme('pixyll', 'Pixyll', false, '#FFFFFF', '#F9F9F9', '#6B6B6B', '#EBEBEB', '#E6E6E6'),
  theme('whitey', 'Whitey', false, '#FEFEFE', '#F7F7F7', '#6F6F6F', '#E9E9E9', '#E6E6E6'),
  theme('night', 'Night', true, '#363B40', '#2E3033', '#B8BFC6', '#44484D', '#1F2123'),
];

export const themeOf = (id) => THEMES.find((t) => t.id === id) ?? THEMES[0];
