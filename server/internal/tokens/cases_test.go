package tokens

import "testing"

func TestCases(t *testing.T) {
	t.Run("SV-TOKEN-01 a token is base64url of 32 random bytes, 43 characters [REQ-07]", newIsBase64URLOfTheRequestedLength)
	t.Run("SV-TOKEN-02 wrong, extended, truncated, empty and aliased tokens do not hash [REQ-07]", hashOfDecodesAndRejectsWhatIsNotExactlyTheRightToken)
	t.Run("SV-TOKEN-03 a keyed hash depends on the secret and keeps its parts apart [REQ-07]", macDependsOnSecretAndParts)
	t.Run("SV-TOKEN-04 digits gives exactly that many digits [REQ-14]", digitsGivesExactlyThatManyDigits)
}
