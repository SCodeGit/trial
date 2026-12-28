UPDATE message_defaults
SET body = replace(body, '\n', char(10));

UPDATE messages
SET body = replace(body, '\n', char(10));
