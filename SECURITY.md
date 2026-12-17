# Security

## Report a problem

Please do not open a public issue. On the repository's **Security** tab, choose **Report a vulnerability** to send a private report. Include the steps to reproduce it, and leave out real credentials and recipient addresses.

Fixes are made on the `main` branch only.

## If your credentials leak

Delete the SMTP credentials in the AWS console and create new ones. Removing them from a file or a later commit is not enough, because git keeps the old version.
