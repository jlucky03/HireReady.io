$headers = @{ Authorization = 'Bearer dev-test-token-12345' }
$body = @{ topic = "RESUME_DATA_STREAM: John Doe`nSoftware Engineer`nExperience: Built Node.js APIs"; difficulty = "medium" } | ConvertTo-Json
$start = Invoke-RestMethod -Uri 'http://localhost:5000/api/interviews/start' -Method Post -Headers $headers -Body $body -ContentType 'application/json'
$start | ConvertTo-Json -Depth 5
$id = $start.interviewId
for ($i=1; $i -le 5; $i++) {
  $answer = "Answer number $i - This is a test response covering architecture and tradeoffs."
  $body = @{ answer = $answer; interviewId = $id } | ConvertTo-Json
  Write-Output ("--- SUBMIT {0} ---" -f $i)
  $res = Invoke-RestMethod -Uri 'http://localhost:5000/api/interviews/submit' -Method Post -Headers $headers -Body $body -ContentType 'application/json' -ErrorAction Stop
  $res | ConvertTo-Json -Depth 5
  Start-Sleep -Seconds 1
}
Write-Output '--- FINAL FETCH ---'
Invoke-RestMethod -Uri ("http://localhost:5000/api/interviews/{0}" -f $id) -Headers $headers -Method Get | ConvertTo-Json -Depth 5
