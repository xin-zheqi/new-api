package aws

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	relaytypes "github.com/QuantumNous/new-api/relaykit/types"
	"github.com/alicebob/miniredis/v2"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/aws/retry"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/bedrockruntime"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAwsChannelRPMDoesNotRetryLocalRejection(t *testing.T) {
	redisServer := miniredis.RunT(t)
	previousClient, previousEnabled := common.RDB, common.RedisEnabled
	redisClient := redis.NewClient(&redis.Options{Addr: redisServer.Addr()})
	common.RDB, common.RedisEnabled = redisClient, true
	t.Cleanup(func() {
		_ = redisClient.Close()
		common.RDB, common.RedisEnabled = previousClient, previousEnabled
	})

	var sends atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		sends.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{}`))
	}))
	defer upstream.Close()
	client := bedrockruntime.New(bedrockruntime.Options{
		Region:       "us-east-1",
		BaseEndpoint: aws.String(upstream.URL),
		Credentials: aws.NewCredentialsCache(credentials.NewStaticCredentialsProvider(
			"access-key", "secret-key", "",
		)),
		HTTPClient: &channelRPMHTTPClient{client: upstream.Client(), channelID: 703, limit: 1},
		Retryer: retry.NewStandard(func(options *retry.StandardOptions) {
			options.MaxAttempts = 3
			options.Backoff = retry.BackoffDelayerFunc(func(int, error) (time.Duration, error) { return 0, nil })
		}),
	})
	_, err := client.InvokeModel(context.Background(), newAwsInvokeModelInput())
	require.NoError(t, err)
	_, err = client.InvokeModel(context.Background(), newAwsInvokeModelInput())
	require.Error(t, err)
	var attemptsError *retry.MaxAttemptsError
	assert.NotErrorAs(t, err, &attemptsError, "local RPM rejection must not enter the SDK retry loop")
	apiErr := newAwsInvokeError(context.Background(), err, "InvokeModel")
	assert.Equal(t, relaytypes.ErrorCodeChannelRPMExceeded, apiErr.GetErrorCode())
	assert.Equal(t, http.StatusTooManyRequests, apiErr.StatusCode)
	assert.Equal(t, int32(1), sends.Load())
}
