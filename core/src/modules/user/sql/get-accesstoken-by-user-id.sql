select token from accesstokens
where user = @id
  and exp >= strftime('%Y%m%d', 'now', 'localtime')
order by id desc
limit 1;
