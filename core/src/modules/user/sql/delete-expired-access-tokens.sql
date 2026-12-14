delete from accesstokens where exp < strftime('%Y%m%d', 'now', 'localtime');
