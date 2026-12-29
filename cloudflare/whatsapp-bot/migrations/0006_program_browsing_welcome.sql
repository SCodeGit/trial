UPDATE messages
SET body = replace(
  body,
  'You can also choose a level below.',
  'Choose a question type, level, semester, and programme below.'
)
WHERE key = 'welcome'
  AND body = (SELECT body FROM message_defaults WHERE key = 'welcome');

UPDATE message_defaults
SET body = replace(
  body,
  'You can also choose a level below.',
  'Choose a question type, level, semester, and programme below.'
)
WHERE key = 'welcome';
